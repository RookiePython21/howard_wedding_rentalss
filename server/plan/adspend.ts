// Daily ad spend from Meta, one row per ad per day. Reads only; it cannot change an ad.
import type { Config } from './config.js'
import type { Db } from './db.js'

const GRAPH = 'https://graph.facebook.com/v21.0'
export const CAMPAIGN = 'Planning Shop' // the ad account is shared, so only campaigns with this in the name count

/** Meta corrects recent days, so every run reads the last `days` again. All pages are read before anything is saved. */
export async function syncAdSpend(db: Db, c: Pick<Config, 'metaAdsToken' | 'metaAdAccount'>, days = 28, now = new Date()): Promise<number> {
  if (!c.metaAdsToken || !/^\d+$/.test(c.metaAdAccount)) return 0
  const all = async (path: string, params: Record<string, string>) => {
    const out: any[] = []; let after = '' // eslint-disable-line @typescript-eslint/no-explicit-any
    for (let page = 0; page < 40; page++) {
      const r = await fetch(`${GRAPH}/act_${c.metaAdAccount}/${path}?${new URLSearchParams({ ...params, filtering: JSON.stringify([{ field: 'campaign.name', operator: 'CONTAIN', value: CAMPAIGN }]), limit: '200', ...(after ? { after } : {}) })}`, { headers: { Authorization: `Bearer ${c.metaAdsToken}` }, signal: AbortSignal.timeout(20_000) })
      const d = await r.json().catch(() => null)
      if (!r.ok || !Array.isArray(d?.data)) throw new Error(`Meta said ${r.status}: ${String(d?.error?.message ?? 'no data').slice(0, 150)}`)
      out.push(...d.data); after = d.paging?.next ? d.paging.cursors?.after ?? '' : ''
      if (!after) return out
    }
    throw new Error('Meta sent more pages than expected')
  }
  const day = (t: number) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
  const [rows, ads] = [await all('insights', { level: 'ad', time_increment: '1', time_range: JSON.stringify({ since: day(now.getTime() - days * 864e5), until: day(now.getTime()) }), fields: 'ad_id,ad_name,campaign_name,spend,impressions,inline_link_clicks' }),
    await all('ads', { fields: 'id,creative{object_story_spec,asset_feed_spec,url_tags}' })]
  // The ad's link carries the same code (S03) that our pages save with each signup.
  const code = new Map(ads.map((a) => [a.id, /utm_content=([\w-]+)/.exec(JSON.stringify(a.creative ?? {}))?.[1] ?? null]))
  await db.tx(async (q) => {
    for (const r of rows) await q.query(
      `insert into plan_ad_spend(day,ad_id,ad_name,campaign,creative,spend_cents,impressions,clicks) values($1,$2,$3,$4,$5,$6,$7,$8)
       on conflict(day,ad_id) do update set ad_name=excluded.ad_name, campaign=excluded.campaign, creative=coalesce(excluded.creative,plan_ad_spend.creative), spend_cents=excluded.spend_cents, impressions=excluded.impressions, clicks=excluded.clicks, read_at=now()`,
      [r.date_start, r.ad_id, r.ad_name, r.campaign_name, code.get(r.ad_id) ?? null, Math.round(Number(r.spend) * 100), Number(r.impressions ?? 0), Number(r.inline_link_clicks ?? 0)])
    await q.query(`insert into plan_marks(name,at) values('ad_spend',now()) on conflict(name) do update set at=now()`)
  })
  return rows.length
}
