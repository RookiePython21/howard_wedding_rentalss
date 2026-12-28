import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setup } from './helpers.js'
import { average, isOurs, median, metrics, metricTables, weekOf } from '../../server/plan/metrics.js'
import { backfillLeads, linkOrder } from '../../server/plan/leads.js'
import { syncAdSpend } from '../../server/plan/adspend.js'
import { NOTICE_VERSION } from '../../src/plan/notice.js'
const vendors = JSON.parse(readFileSync('tests/plan/vendors.fixture.json', 'utf8'))

const ad = (code: string) => ({ utm_source: 'meta', utm_medium: 'paid_social', utm_campaign: 'hwr_planning', utm_content: code, fbclid: 'click123' })
const mailClick = (row: number | string, step = 't1-a') => ({ utm_source: 'hwr', utm_medium: 'email', utm_content: step, utm_term: `m${row}` })
async function shop(env: Record<string, string> = {}) {
  const s = await setup({ PLAN_BUDGET_DAILY_USD: '50', PLAN_RESEND_API_KEY: 'k', PLAN_MAIL_FROM: 'HWR <a@b.c>', PLAN_REPLY_TO: 'own.er@gmail.com', ...env }), f = globalThis.fetch
  globalThis.fetch = (async () => new Response(JSON.stringify({ id: 'm1' }))) as any
  s.deps.findVendors = (async ({ category }: any) => vendors[category]) as any // prices, so the $27 plan can be sold
  const ask = async (b: any, email: string, attribution?: any, headers = {}) => { const r = await b.call('POST', 'budget', { town: 'Salem', state: 'IL', guests: 50, budget: 5000, categories: ['caterers', 'djs'], email, notice: NOTICE_VERSION, attribution }, headers); assert.equal(r.status, 200); await s.settled(); return r.body.id as string }
  const rows = async (sql: string) => (await s.db.query(sql)).rows
  const lead = async (email: string) => (await s.db.query(`select l.* from plan_leads l join plan_customers c on c.id=l.customer_id where c.email=$1`, [email])).rows[0]
  const order = async (id: string) => (await s.db.query(`select * from plan_orders where id=$1`, [id])).rows[0]
  const mail = async (email: string) => (await s.db.query(`insert into plan_mail(dedupe,customer_id,template,status,commercial,sent_at) select 't1:'||id, id, 't1', 'sent', true, now() from plan_customers where email=$1 returning id`, [email])).rows[0].id
  const age = (email: string, days: number) => s.db.query(`update plan_leads set signed_up_at=now()-make_interval(hours=>$2) where customer_id=(select id from plan_customers where email=$1)`, [email, Math.round(days * 24)])
  const spend = (day: string, code: string, cents: number, clicks = 0) => s.db.query(`insert into plan_ad_spend(day,ad_id,ad_name,creative,spend_cents,clicks) values($1,$2,$2,$2,$3,$4)`, [day, code, cents, clicks])
  return { ...s, ask, rows, lead, order, mail, age, spend, end: () => { globalThis.fetch = f } }
}

test('signs up from an ad, buys days later from our email on another device with another address: the ad keeps the credit', async () => {
  const s = await shop(); try {
    const phone = s.browser(); await phone.call('POST', 'event', { name: 'landing_view', attribution: ad('S03') }); await s.ask(phone, 'bride@x.com', ad('S03')); await s.age('bride@x.com', 5)
    const l = await s.lead('bride@x.com'); assert.equal(l.attribution.utm_content, 'S03'); assert.equal(l.attribution.fbclid, undefined)
    const row = await s.mail('bride@x.com'), { order } = await s.complete(s.browser(), 'budget', 2700, 'groom@x.com', { attribution: mailClick(row) })
    const o = await s.order(order); assert.equal(o.lead_id, l.customer_id); assert.equal(o.first_touch.utm_content, 'S03'); assert.equal(o.attribution.utm_content, 't1-a')
    await s.spend('2026-12-26', 'S03', 5000, 40)
    const m = await metrics(s.db, s.deps.config); assert.equal(m.summary.customersFromAds, 1); assert.equal(m.summary.cacCents, 5000); assert.equal(m.summary.returnOnAdSpend, 0.54); assert.ok(Math.abs(m.timing.averageDays! - 5) < 0.01); assert.equal(m.timing.averageSalesEmailsBeforeBuying, 1)
    assert.deepEqual(m.stops, [{ from: 'Email t1', customers: 1, foundByAd: 1, salesCents: 2700 }]); assert.deepEqual([m.ads[0].ad, m.ads[0].signups, m.ads[0].customers, m.ads[0].cacCents], ['S03', 1, 1, 5000])
  } finally { s.end() }
})
test('same browser: an email click neither replaces the ad on the session nor on the order', async () => {
  const s = await shop(); try {
    const b = s.browser(); await b.call('POST', 'event', { name: 'landing_view', attribution: ad('S01') }); await s.ask(b, 'a@x.com'); const row = await s.mail('a@x.com')
    const { order } = await s.complete(b, 'budget', 2700, 'a@x.com', { attribution: mailClick(row) }); assert.equal((await s.order(order)).first_touch.utm_content, 'S01')
    assert.equal((await s.rows(`select attribution->>'utm_content' c from plan_sessions where attribution<>'{}'`))[0].c, 'S01')
  } finally { s.end() }
})
test('the first source stays when they ask again from another ad; a blocked tracker leaves no ad', async () => {
  const s = await shop(); try {
    await s.ask(s.browser(), 'a@x.com', ad('S01')); await s.ask(s.browser(), 'a@x.com', ad('S02')); assert.equal((await s.lead('a@x.com')).attribution.utm_content, 'S01')
    await s.ask(s.browser(), 'b@x.com', ad('S02'), { 'sec-gpc': '1' }); assert.deepEqual((await s.lead('b@x.com')).attribution, {})
  } finally { s.end() }
})
test('a corrected address takes the signup along', async () => {
  const s = await shop(); try {
    const b = s.browser(), id = await s.ask(b, 'typo@x.com', ad('S04')); assert.equal((await b.call('POST', 'budget-email', { id, email: 'right@x.com', notice: NOTICE_VERSION })).status, 200)
    assert.equal((await s.lead('right@x.com')).attribution.utm_content, 'S04'); assert.equal(await s.lead('typo@x.com'), undefined)
  } finally { s.end() }
})
test('bought without signing up: last ad click counts, our own email never does, a made-up mail number is harmless', async () => {
  const s = await shop(); try {
    const one = await s.complete(s.browser(), 'budget', 2700, 'a@x.com', { attribution: ad('S05') }); assert.equal((await s.order(one.order)).first_touch.utm_content, 'S05')
    for (const t of ['999999', "1' or 1=1", '99999999999999999999']) { const x = await s.complete(s.browser(), 'budget', 2700, `z${t.length}@x.com`, { attribution: mailClick(t) }); const o = await s.order(x.order); assert.equal(o.lead_id, null); assert.deepEqual(o.first_touch, {}) }
    const m = await metrics(s.db, s.deps.config); assert.deepEqual([m.summary.customers, m.summary.customersFromAds, m.timing.counted, m.timing.boughtWithoutSigningUp], [4, 1, 0, 4]); assert.equal(m.timing.averageDays, null)
  } finally { s.end() }
})
test('averages, upgrades, refunds, our own orders and young signups', async () => {
  const s = await shop({ PLAN_WEBSITE_SALES: 'yes' }); try {
    const buyers: [string, number, string][] = [['a@x.com', 2, 'S01'], ['b@x.com', 4, 'S01'], ['c@x.com', 12, 'S02'], ['refunded@x.com', 3, 'S02'], ['owner+test@gmail.com', 1, 'S01']]
    const got: Record<string, any> = {}
    for (const [e, d, c] of buyers) { const b = s.browser(); await s.ask(b, e, ad(c)); await s.age(e, d); got[e] = { b, ...(await s.complete(b, 'budget', 2700, e)) } }
    await s.complete(got['a@x.com'].b, 'website', 5200, 'a@x.com')
    await s.ask(s.browser(), 'young@x.com', ad('S01')); await s.ask(s.browser(), 'old@x.com'); await s.age('old@x.com', 40)
    await s.db.query(`update plan_orders set refunded_cents=subtotal_cents where id=$1`, [got['refunded@x.com'].order])
    await s.spend('2026-12-25', 'S01', 6000, 50); await s.spend('2026-12-26', 'S02', 3000, 10)
    const m = await metrics(s.db, s.deps.config), z = m.summary
    assert.deepEqual([z.signups, z.signupsFromAds, z.customers, z.customersFromAds, z.refundedCustomers], [6, 5, 3, 3, 1]); assert.equal(z.cacCents, 3000); assert.equal(z.boughtMoreThanOnce, 1); assert.equal(z.salesCents, 13300); assert.equal(z.costPerAdSignupCents, 1800)
    assert.ok(Math.abs(m.timing.averageDays! - 6) < 0.01); assert.ok(Math.abs(m.timing.medianDays! - 4) < 0.01)
    assert.deepEqual(m.timing.within7, { of: 2, rate: 0 }) // only the 12 and 40 day old signups have had 7 days, and neither bought within 7
    assert.deepEqual(m.timing.within30, { of: 1, rate: 0 }); assert.deepEqual(m.timing.within60, { of: 0, rate: null })
    assert.deepEqual(m.spread.map((x) => x.customers), [0, 1, 1, 1, 0, 0]); assert.equal(m.ads.find((x) => x.ad === 'S02')!.cacCents, 3000)
    for (const t of [m.months, m.cohorts]) { assert.equal(t.reduce((n, r) => n + r.spendCents, 0), 9000); assert.equal(t.reduce((n, r) => n + r.signups, 0), 6); assert.equal(t.reduce((n, r) => n + r.customers, 0), 3) }
    const page = await s.browser().call('GET', 'admin', undefined, { authorization: `Bearer ${'a'.repeat(30)}` }); assert.equal(page.status, 200); assert.match(page.body, /Average CAC[\s\S]*\$30\.00/); assert.match(page.body, /never been read from Meta/); assert.doesNotMatch(page.body, /NaN|undefined|Infinity|@x\.com/)
  } finally { s.end() }
})
test('an empty shop says none yet, never zero or NaN', async () => {
  const s = await shop(); try { const m = await metrics(s.db, s.deps.config); assert.equal(m.summary.cacCents, null); assert.doesNotMatch(JSON.stringify(metricTables(m)), /NaN|undefined|Infinity/) } finally { s.end() }
})
test('small math', () => {
  assert.equal(average([]), null); assert.equal(median([3, 1, 2]), 2); assert.equal(median([4, 1, 2, 3]), 2.5); assert.equal(weekOf('2026-12-27'), '2026-12-21'); assert.equal(weekOf('2026-12-28'), '2026-12-28')
  const o = isOurs({ replyTo: 'Shop <own.er@gmail.com>', alertEmail: '', supportEmail: '' }); assert.ok(o('owner+1@gmail.com')); assert.ok(o('delivered@resend.dev')); assert.ok(!o('someone@gmail.com')); assert.ok(!o(null))
})
test('older signups and orders are filled in once, from what the browser clicked before signing up', async () => {
  const s = await shop(); try {
    const b = s.browser(); await b.call('POST', 'event', { name: 'landing_view', attribution: ad('S03') }); await s.ask(b, 'a@x.com'); const { order } = await s.complete(b, 'budget', 2700, 'a@x.com')
    await s.ask(s.browser(), 'plain@x.com')
    await s.db.query('delete from plan_leads'); await s.db.query('update plan_orders set lead_id=null, first_touch=null')
    assert.deepEqual(await backfillLeads(s.db), { leads: 2, fromAds: 1, orders: 1 }); assert.deepEqual(await backfillLeads(s.db), { leads: 0, fromAds: 0, orders: 0 })
    assert.equal((await s.order(order)).first_touch.utm_content, 'S03'); assert.ok((await metrics(s.db, s.deps.config)).timing.averageDays! >= 0)
    await linkOrder(s.db, 'missing')
  } finally { s.end() }
})
test('ad spend: every page, latest numbers win, and a Meta error saves nothing', async () => {
  const s = await shop(), c = { metaAdsToken: 't', metaAdAccount: '123' }; try {
    let cost = '10.50', bad = false; const seen: string[] = []
    globalThis.fetch = (async (u: any) => {
      const url = new URL(String(u)); seen.push(url.pathname); if (bad) return new Response(JSON.stringify({ error: { message: 'expired' } }), { status: 400 })
      if (url.pathname.endsWith('/ads')) return new Response(JSON.stringify({ data: [{ id: '1', creative: { object_story_spec: { link_data: { link: 'https://x.test/plan/cost?utm_medium=paid_social&utm_content=S03' } } } }] }))
      const row = (id: string, spend: string) => ({ ad_id: id, ad_name: `ad ${id}`, campaign_name: 'Planning Shop', date_start: '2026-12-26', spend, impressions: '100', inline_link_clicks: '7' })
      return new Response(JSON.stringify(url.searchParams.get('after') ? { data: [row('2', '1')] } : { data: [row('1', cost)], paging: { next: 'x', cursors: { after: 'p2' } } }))
    }) as any
    assert.equal(await syncAdSpend(s.db, c), 2); cost = '12.25'; await syncAdSpend(s.db, c)
    assert.deepEqual((await s.rows('select ad_id, creative, spend_cents, clicks from plan_ad_spend order by 1')), [{ ad_id: '1', creative: 'S03', spend_cents: 1225, clicks: 7 }, { ad_id: '2', creative: null, spend_cents: 100, clicks: 7 }])
    bad = true; await assert.rejects(syncAdSpend(s.db, c), /expired/); assert.equal((await s.rows('select 1 from plan_ad_spend')).length, 2)
    const n = seen.length; assert.equal(await syncAdSpend(s.db, { metaAdsToken: '', metaAdAccount: '' }), 0); assert.equal(seen.length, n)
  } finally { s.end() }
})
