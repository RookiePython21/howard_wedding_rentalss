// The sales emails after a free budget. Off unless PLAN_FOLLOWUPS_ENABLED=yes. Each person's next email is worked out from
// what they have done, and every rule is checked again just before it goes out (maySend).
import type { Config } from './config.js'
import type { Db, Q, Row } from './db.js'
import { sha, sign } from './security.js'
import { testOf, type Arm, type TestId } from '../../src/plan/subjects.js'
import { enqueue, type Template } from './mail.js'
import { offerOn } from './workspaces.js'
import { parseWorkspace, type Workspace } from '../../src/plan/workspace.js'
import { NOTICE_VERSION } from '../../src/plan/notice.js'
import type { BudgetResult } from '../../src/plan/budget.js'
import { highestTier, quoteFor, type Tier } from '../../src/plan/catalog.js'
import { hostedUntil } from '../../src/plan/site.js'

export const CONSENT_PURPOSE = 'marketing_email'
export const CONSENT_TEXT_VERSION = '2026-12-22: Email me wedding planning tips and offers from Howard Wedding Rentals.'
const HOUR = 3600e3
/** Hours after the start. Nothing in the series goes out after day 10. */
const SERIES: [Template, number][] = [['t1', 4], ['t2', 48], ['t3', 96]]
const SERIES_ENDS = 240
/** The wedding website, for planner buyers. Hours after they first use the planner. */
const WEBSITE_SERIES: [Template, number][] = [['c1', 24], ['c2', 72], ['c3', 120]]
const WEBSITE_ENDS = 14 * 24
/** People who signed up before the website went on sale hear about it once, after the first series. */
const WEBSITE_LAUNCH = Date.parse('2026-12-26T14:15:00Z')
export const SALES: Template[] = ['t1', 't2', 't3', 'r1', 'a1', 'c1', 'c2', 'c3', 'r2', 'w1', 'news']

// ---- Sending hours: 9 am to 7 pm where the wedding is. States with two zones use the one most people live in. --------
const ZONES: Record<string, string> = Object.fromEntries(([['America/New_York', 'CT DE DC FL GA IN KY ME MD MA MI NH NJ NY NC OH PA RI SC VT VA WV'], ['America/Denver', 'CO ID MT NM UT WY'], ['America/Phoenix', 'AZ'], ['America/Los_Angeles', 'CA NV OR WA'], ['America/Anchorage', 'AK'], ['Pacific/Honolulu', 'HI']] as const).flatMap(([z, s]) => s.split(' ').map((x) => [x, z])))
export const zoneOf = (state?: string | null) => ZONES[state ?? ''] ?? 'America/Chicago'
export const goodHour = (state: string | null | undefined, now: Date) => { const h = Number(now.toLocaleString('en-US', { timeZone: zoneOf(state), hour: 'numeric', hourCycle: 'h23' })); return h >= 9 && h < 19 }

/** Has the buyer done anything in the planner beyond opening it? */
export const used = (w: Workspace | null) => !!w && (w.tasks.length > 0 || w.scenarios.length > 0 || Object.keys(w.edits).length > 0 || w.options.some((o) => o.basis !== 'posted' || (o.status !== 'open' && !(o.status === 'chosen' && w.built?.[o.cat] === o.id)) || o.payments.length > 0 || o.fees.some((f) => f.state !== 'unknown')))

interface Facts { id: string; email: string; start: Date | null; existing: boolean; budget: Row | null; orders: Row[]; plan: Workspace | null; /** First seen using the planner. */ usedAt: Date | null; /** Their wedding website, once set up. */ site: Row | null; websiteForSale: boolean; sent: Row[] }
async function factsFor(q: Q, c: Config, id: string): Promise<Facts | null> {
  const p = (await q.query(
    `select c.id, c.email, n.started_at, n.source from plan_customers c join plan_enrollments n on n.customer_id=c.id
     where c.id=$1 and exists(select 1 from plan_consents k where k.customer_id=c.id and k.purpose=$2 and k.withdrawn_at is null) and not exists(select 1 from plan_suppressed s where s.email=c.email)`, [id, CONSENT_PURPOSE])).rows[0]
  if (!p) return null
  const budget = (await q.query(`select * from plan_budgets where customer_id=$1 order by created_at desc limit 1`, [id])).rows[0] ?? null
  // Checkout does not know the email until it is paid, so an unpaid one is found through the browser that asked for the budget.
  const mine = `(o.customer_id=$1 or o.session_hash in (select id_hash from plan_sessions where customer_id=$1 union select session_hash from plan_budgets where customer_id=$1))`
  const orders = (await q.query(`select o.*, e.status ent from plan_orders o left join plan_entitlements e on e.order_id=o.id where ${mine} order by o.created_at`, [id])).rows
  const w = (await q.query(`select w.data, w.used_at from plan_workspaces w join plan_orders o on o.id=w.order_id where ${mine} order by w.updated_at desc limit 1`, [id])).rows[0]
  const site = (await q.query(`select s.live_at from plan_sites s join plan_orders o on o.id=s.order_id where ${mine} order by s.live_at desc nulls last limit 1`, [id])).rows[0] ?? null
  const sent = (await q.query(`select template, status, coalesce(sent_at,created_at) at from plan_mail where customer_id=$1 and commercial and status<>'canceled' order by id`, [id])).rows
  return { id, email: p.email, start: p.started_at ? new Date(p.started_at) : null, existing: p.source === 'existing', budget, orders, plan: w ? parseWorkspace(w.data) : null, usedAt: w?.used_at ? new Date(w.used_at) : null, site, websiteForSale: c.forSale.includes('website'), sent }
}

const dateOf = (f: Facts): string => f.plan?.date || f.budget?.wedding_date || ''
/** Reasons that stop every sales email. */
function stopped(f: Facts, now: Date): boolean {
  const date = dateOf(f)
  return (!!date && date < now.toISOString().slice(0, 10)) || f.orders.some((o) => o.status === 'processing' || o.refunded_cents > 0 || ['refunded', 'disputed'].includes(o.status))
}
/** The one email this person should get now, if any. */
export function nextFor(f: Facts, now: Date, c: Config): { template: Template; payload: object } | null {
  if (stopped(f, now)) return null
  const hours = (d: Date | string) => (now.getTime() - new Date(d).getTime()) / HOUR, had = (t: Template) => f.sent.some((m) => m.template === t)
  if (f.sent.some((m) => hours(m.at) < 24) || f.sent.filter((m) => hours(m.at) < 168).length >= 3) return null
  const paid = f.orders.filter((o) => o.ent === 'active'), tier = highestTier(paid.map((o) => o.target as Tier)), date = dateOf(f)
  if (tier === 'website') { // nothing left to sell: one nudge if it was never published
    const age = hours(paid.find((o) => o.target === 'website')!.paid_at)
    return !had('w1') && !f.site?.live_at && age >= 48 && age < 14 * 24 ? { template: 'w1', payload: { started: !!f.site } } : null
  }
  // The website is never offered when hosting bought today would end before the wedding.
  const website = f.websiteForSale && (!date || date <= hostedUntil(now).toISOString().slice(0, 10)), quote = quoteFor('website', tier), price = { due: quote.dueCents, paid: quote.paidCents }
  const unpaid = f.orders.filter((o) => ['open', 'expired', 'creating'].includes(o.status) && (o.target === 'budget' ? !paid.length : o.target === 'website' && website)).at(-1), help: Template = unpaid?.target === 'website' ? 'r2' : 'r1'
  if (unpaid && !had(help)) {
    const age = hours(unpaid.created_at)
    if (age < 24) return null // give them a day to come back on their own
    if (age < 168) return { template: help, payload: help === 'r2' ? price : theirs(f, c) }
  }
  if (f.sent.some((m) => ['r1', 'r2'].includes(m.template) && hours(m.at) < 48)) return null
  if (paid.length) {
    const first = paid.find((o) => ['budget', 'planner', 'complete'].includes(o.target)), age = first ? hours(first.paid_at) : 0
    if (!first) return null
    if (!used(f.plan)) return !had('a1') && age >= 48 && age < 14 * 24 ? { template: 'a1', payload: {} } : null
    const step = WEBSITE_SERIES.find(([t]) => !had(t))
    if (!website || !f.usedAt || !step || hours(f.usedAt) < step[1] || hours(f.usedAt) >= WEBSITE_ENDS) return null
    return { template: step[0], payload: { ...price, soon: !!date && new Date(date).getTime() - now.getTime() < 90 * 24 * HOUR } }
  }
  const t3 = f.sent.find((m) => m.template === 't3')
  if (t3) return website && !had('news') && f.start && f.start.getTime() < WEBSITE_LAUNCH && hours(t3.at) >= 48 && hours(f.start) < 21 * 24 ? { template: 'news', payload: price } : null
  if (!f.start || hours(f.start) >= SERIES_ENDS) return null
  const step = SERIES.find(([t]) => !had(t))
  if (!step || hours(f.start) < step[1]) return null
  const b = f.budget, r = b?.result as BudgetResult | null
  const per = (r?.rows.find((x) => x.category === 'caterers')?.vendors ?? []).flatMap((v) => (v.unit === 'per_guest' && v.low ? [v.low] : []))
  return { template: step[0], payload: { town: b?.town, guests: b?.guests, perGuest: per.length ? Math.min(...per) : null, venue: !b || (b.categories as string[]).includes('venues'), existing: f.existing, ...theirs(f, c) } }
}
/** Their own numbers, and a link that opens them on any device. The link ends when the free budget is erased. */
const theirs = (f: Facts, c: Config) => ({ offer: f.budget ? offerOn(f.budget) : null, ...(f.budget ? { token: sign({ k: 'budget', b: f.budget.id, exp: new Date(f.budget.created_at).getTime() + 30 * 24 * HOUR }, c.signingSecret) } : {}) })

/** Even split: the subject sent less often so far goes next. A tie is broken by the person, so nobody always gets the same side. */
async function armFor(q: Q, test: TestId | null, id: string): Promise<Arm> {
  const r = (await q.query(`select count(*) filter(where variant='a')::int a, count(*) filter(where variant='b')::int b from plan_mail where test=$1 and status<>'canceled'`, [test])).rows[0]
  return r.a !== r.b ? (r.a < r.b ? 'a' : 'b') : parseInt(sha(`${test}:${id}`).slice(0, 2), 16) % 2 ? 'b' : 'a'
}

export async function queueFollowups(db: Db, c: Config, now = new Date()): Promise<number> {
  if (!c.followupsEnabled || !c.postalAddress) return 0
  // New sign-ups join by themselves once their budget is out. People from before the notice join only through scripts/plan-enroll.ts.
  await db.query(
    `insert into plan_enrollments(customer_id,source,started_at) select k.customer_id, 'signup', greatest(min(k.granted_at), min(b.sent_at)) from plan_consents k join plan_budgets b on b.customer_id=k.customer_id and b.status='sent'
     where k.purpose=$1 and k.withdrawn_at is null and k.text_version=$2 group by 1 on conflict do nothing`, [CONSENT_PURPOSE, NOTICE_VERSION])
  // The website series counts from the first real use of the planner. This runs every few minutes, so the time is close enough.
  for (const w of (await db.query(`select w.order_id, w.data from plan_workspaces w join plan_entitlements e on e.order_id=w.order_id and e.status='active' where w.used_at is null`)).rows)
    if (used(parseWorkspace(w.data))) await db.query(`update plan_workspaces set used_at=$2 where order_id=$1 and used_at is null`, [w.order_id, now])
  const people = (await db.query(`select n.customer_id id, (select state from plan_budgets b where b.customer_id=n.customer_id order by created_at desc limit 1) state from plan_enrollments n`)).rows
  let n = 0
  for (const p of people) {
    if (!goodHour(p.state, now)) continue
    n += await db.tx(async (q) => {
      await q.query(`select id from plan_customers where id=$1 for update`, [p.id])
      const f = await factsFor(q, c, p.id), next = f && nextFor(f, now, c)
      if (!next) return 0
      // One that was canceled before it left does not block the rest of the series.
      await q.query(`delete from plan_mail where dedupe=$1 and status='canceled'`, [`${next.template}:${p.id}`])
      const test = testOf(next.template, next.payload as Row)
      return (await enqueue(q, { test, variant: await armFor(q, test, p.id), dedupe: `${next.template}:${p.id}`, template: next.template, to: f.email, customerId: p.id, payload: { ...next.payload, unsubscribe: unsubscribeToken(c, p.id, now) } })) ? 1 : 0
    })
  }
  return n
}
export const unsubscribeToken = (c: Config, id: string, now = new Date()) => sign({ k: 'unsub', c: id, exp: now.getTime() + 365 * 86400e3 }, c.signingSecret)

/** The last look before a sales email leaves. "wait" keeps it for later, "stop" cancels it. */
export async function maySend(db: Db, c: Config, m: Row, now = new Date()): Promise<'send' | 'wait' | 'stop'> {
  if (!c.followupsEnabled || !c.postalAddress) return 'wait'
  const f = await factsFor(db, c, m.customer_id)
  if (!f || now.getTime() - new Date(m.created_at).getTime() > 48 * HOUR) return 'stop'
  const next = nextFor({ ...f, sent: f.sent.filter((x) => x.template !== m.template) }, now, c)
  if (!next || next.template !== m.template) return 'stop'
  m.payload = { ...m.payload, ...next.payload } // prices and details as they are now, not as they were when it was queued
  return goodHour(f.budget?.state, now) ? 'send' : 'wait'
}

/** People who never agreed to tips get one plain notice before their free budget is erased. No offer in it. */
export async function queueEraseNotices(db: Db, c: Config): Promise<number> {
  if (!c.followupsEnabled) return 0
  const rows = (await db.query(
    `select distinct on (b.customer_id) b.id, b.customer_id, b.town, b.sent_at, b.created_at + interval '30 days' gone, c.email from plan_budgets b join plan_customers c on c.id=b.customer_id
     where b.status='sent' and b.created_at < now()-interval '25 days' and b.created_at > now()-interval '29 days' and not exists(select 1 from plan_consents k where k.customer_id=c.id)
       and not exists(select 1 from plan_entitlements e where e.customer_id=c.id) and not exists(select 1 from plan_budgets n where n.customer_id=c.id and n.created_at > b.created_at) and not exists(select 1 from plan_suppressed s where s.email=c.email)`)).rows
  let n = 0
  for (const r of rows) if (await enqueue(db, { dedupe: `erase:${r.id}`, template: 'erase', to: r.email, customerId: r.customer_id, payload: { town: r.town, sent: day(r.sent_at), gone: day(r.gone) } })) n++
  return n
}
const day = (d: string | Date) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
