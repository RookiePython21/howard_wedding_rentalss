// The sales emails after a free budget. Off unless PLAN_FOLLOWUPS_ENABLED=yes. Each person's next email is worked out from
// what they have done, and every rule is checked again just before it goes out (maySend).
import type { Config } from './config.js'
import type { Db, Q, Row } from './db.js'
import { sign } from './security.js'
import { enqueue, type Template } from './mail.js'
import { parseWorkspace, type Workspace } from '../../src/plan/workspace.js'
import { NOTICE_VERSION } from '../../src/plan/notice.js'
import type { BudgetResult } from '../../src/plan/budget.js'

export const CONSENT_PURPOSE = 'marketing_email'
export const CONSENT_TEXT_VERSION = '2026-12-22: Email me wedding planning tips and offers from Howard Wedding Rentals.'
const HOUR = 3600e3
/** Hours after the start. Nothing in the series goes out after day 10. */
const SERIES: [Template, number][] = [['t1', 4], ['t2', 48], ['t3', 96]]
const SERIES_ENDS = 240
export const SALES: Template[] = ['t1', 't2', 't3', 'r1', 'a1']

// ---- Sending hours: 9 am to 7 pm where the wedding is. States with two zones use the one most people live in. --------
const ZONES: Record<string, string> = Object.fromEntries(([['America/New_York', 'CT DE DC FL GA IN KY ME MD MA MI NH NJ NY NC OH PA RI SC VT VA WV'], ['America/Denver', 'CO ID MT NM UT WY'], ['America/Phoenix', 'AZ'], ['America/Los_Angeles', 'CA NV OR WA'], ['America/Anchorage', 'AK'], ['Pacific/Honolulu', 'HI']] as const).flatMap(([z, s]) => s.split(' ').map((x) => [x, z])))
export const zoneOf = (state?: string | null) => ZONES[state ?? ''] ?? 'America/Chicago'
export const goodHour = (state: string | null | undefined, now: Date) => { const h = Number(now.toLocaleString('en-US', { timeZone: zoneOf(state), hour: 'numeric', hourCycle: 'h23' })); return h >= 9 && h < 19 }

/** Has the buyer done anything in the planner beyond opening it? */
export const used = (w: Workspace | null) => !!w && (w.tasks.length > 0 || w.scenarios.length > 0 || Object.keys(w.edits).length > 0 || w.options.some((o) => o.basis !== 'posted' || o.status !== 'open' || o.payments.length > 0 || o.fees.some((f) => f.state !== 'unknown')))

interface Facts { id: string; email: string; start: Date | null; existing: boolean; budget: Row | null; orders: Row[]; plan: Workspace | null; sent: Row[] }
async function factsFor(q: Q, id: string): Promise<Facts | null> {
  const p = (await q.query(
    `select c.id, c.email, n.started_at, n.source from plan_customers c join plan_enrollments n on n.customer_id=c.id
     where c.id=$1 and exists(select 1 from plan_consents k where k.customer_id=c.id and k.purpose=$2 and k.withdrawn_at is null) and not exists(select 1 from plan_suppressed s where s.email=c.email)`, [id, CONSENT_PURPOSE])).rows[0]
  if (!p) return null
  const budget = (await q.query(`select * from plan_budgets where customer_id=$1 order by created_at desc limit 1`, [id])).rows[0] ?? null
  // Checkout does not know the email until it is paid, so an unpaid one is found through the browser that asked for the budget.
  const orders = (await q.query(
    `select o.*, e.status ent from plan_orders o left join plan_entitlements e on e.order_id=o.id where o.customer_id=$1
       or o.session_hash in (select id_hash from plan_sessions where customer_id=$1 union select session_hash from plan_budgets where customer_id=$1) order by o.created_at`, [id])).rows
  const w = (await q.query(`select w.data from plan_workspaces w join plan_orders o on o.id=w.order_id where o.customer_id=$1 order by w.updated_at desc limit 1`, [id])).rows[0]
  const sent = (await q.query(`select template, status, coalesce(sent_at,created_at) at from plan_mail where customer_id=$1 and commercial and status<>'canceled' order by id`, [id])).rows
  return { id, email: p.email, start: p.started_at ? new Date(p.started_at) : null, existing: p.source === 'existing', budget, orders, plan: w ? parseWorkspace(w.data) : null, sent }
}

/** Reasons that stop every sales email. */
function stopped(f: Facts, now: Date): boolean {
  const date = f.plan?.date || f.budget?.wedding_date
  return (!!date && date < now.toISOString().slice(0, 10)) || f.orders.some((o) => o.status === 'processing' || o.refunded_cents > 0 || ['refunded', 'disputed'].includes(o.status))
}
/** The one email this person should get now, if any. */
export function nextFor(f: Facts, now: Date): { template: Template; payload: object } | null {
  if (stopped(f, now)) return null
  const hours = (d: Date | string) => (now.getTime() - new Date(d).getTime()) / HOUR, had = (t: Template) => f.sent.some((m) => m.template === t)
  if (f.sent.some((m) => hours(m.at) < 24) || f.sent.filter((m) => hours(m.at) < 168).length >= 3) return null
  const paid = f.orders.filter((o) => o.ent === 'active')
  if (paid.length) { // a buyer who has not started yet
    const first = paid.find((o) => ['budget', 'planner', 'complete'].includes(o.target)), age = first ? hours(first.paid_at) : 0
    return first && !had('a1') && !used(f.plan) && age >= 48 && age < 14 * 24 ? { template: 'a1', payload: {} } : null
  }
  const unpaid = f.orders.filter((o) => ['open', 'expired', 'creating'].includes(o.status) && o.target === 'budget').at(-1)
  if (unpaid && !had('r1')) {
    const age = hours(unpaid.created_at)
    if (age < 24) return null // give them a day to come back on their own
    if (age < 168) return { template: 'r1', payload: {} }
  }
  const r1 = f.sent.find((m) => m.template === 'r1'); if (r1 && hours(r1.at) < 48) return null
  if (!f.start || hours(f.start) >= SERIES_ENDS) return null
  const step = SERIES.find(([t]) => !had(t))
  if (!step || hours(f.start) < step[1]) return null
  const b = f.budget, r = b?.result as BudgetResult | null
  const per = (r?.rows.find((x) => x.category === 'caterers')?.vendors ?? []).flatMap((v) => (v.unit === 'per_guest' && v.low ? [v.low] : []))
  return { template: step[0], payload: { town: b?.town, guests: b?.guests, perGuest: per.length ? Math.min(...per) : null, venue: !b || (b.categories as string[]).includes('venues'), existing: f.existing } }
}

export async function queueFollowups(db: Db, c: Config, now = new Date()): Promise<number> {
  if (!c.followupsEnabled || !c.postalAddress) return 0
  // New sign-ups join by themselves once their budget is out. People from before the notice join only through scripts/plan-enroll.ts.
  await db.query(
    `insert into plan_enrollments(customer_id,source,started_at) select k.customer_id, 'signup', greatest(min(k.granted_at), min(b.sent_at)) from plan_consents k join plan_budgets b on b.customer_id=k.customer_id and b.status='sent'
     where k.purpose=$1 and k.withdrawn_at is null and k.text_version=$2 group by 1 on conflict do nothing`, [CONSENT_PURPOSE, NOTICE_VERSION])
  const people = (await db.query(`select n.customer_id id, (select state from plan_budgets b where b.customer_id=n.customer_id order by created_at desc limit 1) state from plan_enrollments n`)).rows
  let n = 0
  for (const p of people) {
    if (!goodHour(p.state, now)) continue
    n += await db.tx(async (q) => {
      await q.query(`select id from plan_customers where id=$1 for update`, [p.id])
      const f = await factsFor(q, p.id), next = f && nextFor(f, now)
      if (!next) return 0
      return (await enqueue(q, { dedupe: `${next.template}:${p.id}`, template: next.template, to: f.email, customerId: p.id, payload: { ...next.payload, unsubscribe: unsubscribeToken(c, p.id, now) } })) ? 1 : 0
    })
  }
  return n
}
export const unsubscribeToken = (c: Config, id: string, now = new Date()) => sign({ k: 'unsub', c: id, exp: now.getTime() + 365 * 86400e3 }, c.signingSecret)

/** The last look before a sales email leaves. "wait" keeps it for later, "stop" cancels it. */
export async function maySend(db: Db, c: Config, m: Row, now = new Date()): Promise<'send' | 'wait' | 'stop'> {
  if (!c.followupsEnabled || !c.postalAddress) return 'wait'
  const f = await factsFor(db, m.customer_id)
  if (!f || now.getTime() - new Date(m.created_at).getTime() > 48 * HOUR) return 'stop'
  if (nextFor({ ...f, sent: f.sent.filter((x) => x.template !== m.template) }, now)?.template !== m.template) return 'stop'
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
