import type { Config } from './config.js'
import type { Db, Row } from './db.js'
import { metrics, metricTables } from './metrics.js'

/** Credit goes to the ad behind the signup, or the last paid click within 7 days for someone who never signed up. Upgrades stay with the buyer's first ad. */
export async function adminReport(db: Db, c: Config, typed: Record<string, number> = {}) {
  const mode = c.live
  const read = (await db.query(`select creative, sum(spend_cents)::int cents from plan_ad_spend where creative is not null group by 1`)).rows
  const spendCents: Record<string, number> = { ...Object.fromEntries(read.map((r) => [r.creative, r.cents])), ...typed }
  const rows = (await db.query(
    `with firsts as (
       select distinct on (customer_id) customer_id, coalesce(nullif(coalesce(first_touch,attribution)->>'utm_content',''),'unattributed') creative, coalesce(coalesce(first_touch,attribution)->>'landing','unknown') route
       from plan_orders where paid_at is not null and livemode=$1 order by customer_id, paid_at)
     select f.creative, f.route, count(distinct o.customer_id)::int buyers, count(*)::int orders,
       sum(o.subtotal_cents)::int sales, sum(o.refunded_cents)::int refunds, sum(o.fee_cents)::int fees, count(*) filter (where o.fee_cents is null)::int fees_missing,
       count(*) filter (where o.prior is not null)::int upgrades
     from plan_orders o join firsts f using(customer_id) where o.paid_at is not null and o.livemode=$1 group by 1,2 order by sales desc`, [mode])).rows
  const funnel = (await db.query(`select coalesce(creative,'unattributed') creative, name, count(distinct session_hash)::int people from plan_events group by 1,2 order by 1,2`)).rows
  const by: Row = {}
  for (const r of rows) {
    const b = (by[r.creative] ??= { creative: r.creative, buyers: 0, orders: 0, upgrades: 0, sales: 0, refunds: 0, fees: 0, feesMissing: 0 })
    for (const k of ['buyers', 'orders', 'upgrades', 'sales', 'refunds', 'fees']) b[k] += r[k] ?? 0
    b.feesMissing += r.fees_missing
  }
  for (const k of Object.keys(spendCents)) by[k] ??= { creative: k, buyers: 0, orders: 0, upgrades: 0, sales: 0, refunds: 0, fees: 0, feesMissing: 0 }
  const div = (a: number, b: number) => (b ? a / b : null) // zero denominators are "unavailable", not 0
  const creatives = Object.values(by).map((b: Row) => {
    const spend = spendCents[b.creative] ?? null
    return { ...b, spend, roas: spend === null ? null : div(b.sales, spend), cac: spend === null ? null : div(spend, b.buyers), revenuePerBuyer: div(b.sales, b.buyers), contribution: b.sales - b.refunds - b.fees - (spend ?? 0) }
  })
  const support = (await db.query(`select id, status, target, prior, subtotal_cents, refunded_cents, review, created_at from plan_orders where review is not null or status in ('failed','review','disputed') order by created_at desc limit 50`)).rows
  const mail = (await db.query(`select id, template, status, attempts, last_error, created_at from plan_mail where status in ('queued','retry','failed','sending') order by id desc limit 50`)).rows
  const subjects = await subjectTest(db)
  const downloads = (await db.query(`select file_id, count(*)::int n, max(created_at) last from plan_downloads group by 1 order by 2 desc`)).rows
  const recent = (await db.query(`select id, status, target, prior, subtotal_cents, tax_cents, paid_cents, fee_cents, refunded_cents, created_at, paid_at from plan_orders order by created_at desc limit 50`)).rows
  return { mode: mode ? 'live' : 'test', generatedAt: new Date().toISOString(), metrics: await metrics(db, c), creatives, subjects, funnel, support, mail, downloads, recent }
}
/** One row per email and subject. A click needs a real browser on our page, so link scanners do not count. */
export const subjectTest = async (db: Db): Promise<Row[]> => (await db.query(
  `with sent as (
     select m.*, lead(sent_at) over (partition by customer_id order by sent_at, id) next_at from plan_mail m where commercial and status='sent')
   select test email, variant version, subject, count(*)::int sent, count(*) filter (where delivery='delivered')::int delivered, count(opened_at)::int opened,
     count(*) filter (where exists(select 1 from plan_events e where e.attribution->>'utm_term'='m'||s.id))::int clicked,
     count(*) filter (where exists(select 1 from plan_orders o where o.paid_at>s.sent_at and o.paid_at<s.sent_at+interval '7 days' and (s.next_at is null or o.paid_at<s.next_at) and o.subtotal_cents>0
       and (o.customer_id=s.customer_id or o.session_hash in (select session_hash from plan_budgets where customer_id=s.customer_id))))::int bought,
     count(*) filter (where exists(select 1 from plan_consents k where k.customer_id=s.customer_id and k.withdrawn_at>s.sent_at and (s.next_at is null or k.withdrawn_at<s.next_at)))::int unsubscribed
   from sent s where test is not null group by 1,2,3 order by 1,2,3`)).rows
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`)
const table = (title: string, rows: Row[]) => `<h2>${title}</h2>` + (rows.length ? `<div class="w"><table><tr>${Object.keys(rows[0]).map((k) => `<th>${esc(k)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${Object.values(r).map((v) => `<td>${v === null ? 'unavailable' : esc(v instanceof Date ? v.toISOString().slice(0, 16) : typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(2) : v)}</td>`).join('')}</tr>`).join('')}</table></div>` : '<p>None.</p>')
export const adminPage = (d: Awaited<ReturnType<typeof adminReport>>) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Planning shop</title>
<style>body{font:15px/1.5 system-ui;margin:24px;color:#193D34;background:#FAF7F0}table{border-collapse:collapse;background:#fff}th,td{border:1px solid #ddd6c6;padding:6px 10px;text-align:left;white-space:nowrap}.w{overflow-x:auto}</style>
<h1>Planning shop (${d.mode} orders)</h1><p>Before sales tax. Read ${d.generatedAt}. Ad spend ${d.metrics.summary.spendReadAt ? `last read from Meta ${new Date(d.metrics.summary.spendReadAt).toISOString()}` : '<strong>has never been read from Meta, so CAC is not right yet</strong>'}. Orders come from Stripe, not from Meta's reporting. Our own test signups and orders are left out of the tables down to "Last stop". Averages move a lot until there are about 30 customers. Signups with tracking blocked count as not from ads, so ad CAC can read a little high.</p>
${metricTables(d.metrics).map(([t, r]) => table(t, r)).join('')}<h2>Raw tables</h2><p>Money below is in cents and includes our own test orders. Type in spend by hand with <code>?spend_A1=120.50</code>.</p>
${table('By creative', d.creatives)}${table('Subject line test', d.subjects)}<p>Clicks and purchases decide a winner. Some mail apps open every email by themselves, so opens run high. A purchase or unsubscribe counts for the last sales email sent before it, purchases for 7 days.</p>${table('Funnel (people per event)', d.funnel)}${table('Needs a person', d.support)}${table('Mail not sent yet', d.mail)}${table('Downloads', d.downloads)}${table('Recent orders', d.recent)}</html>`
