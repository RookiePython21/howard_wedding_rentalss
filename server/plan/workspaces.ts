// The paid budget and vendor planner on the server: who may open which plan, bringing in the free budget, saving, reminders.
import type { Config } from './config.js'
import type { Db, Q, Row } from './db.js'
import type { Viewer } from './orders.js'
import { enqueue } from './mail.js'
import { sign, unsign } from './security.js'
import { isPick, type BudgetResult, type Pick, type Vendor } from '../../src/plan/budget.js'
import { TIER_ORDER, hasPlan } from '../../src/plan/catalog.js'
import { buildWedding, offerOf, pricedIn, withKeep, type Offer } from '../../src/plan/build.js'
import { active, addResult, balance, bills, daysBetween, newWorkspace, parseWorkspace, type Workspace } from '../../src/plan/workspace.js'

export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
export const WITH_PLAN = TIER_ORDER.filter(hasPlan)

/** A plan belongs to an order. The viewer sees it from the browser that paid, or after proving the email. Never by typing an address. */
const find = async (q: Q, v: Viewer): Promise<Row | undefined> => (await q.query(
  `select w.*, o.session_hash from plan_workspaces w join plan_orders o on o.id=w.order_id where o.session_hash=$1 or ($2::text is not null and o.customer_id=$2) order by w.updated_at desc, w.order_id limit 1`, [v.hash, v.customerId])).rows[0]

const asResult = (b: Row): BudgetResult => ({ ...(b.result as BudgetResult), budgetCents: centsOf(b), date: b.wedding_date ?? '' })
const centsOf = (b: Row): number | null => (b.budget_cents === null ? null : Number(b.budget_cents)) // pg returns bigint as text
export const keepOf = (b: Row): Pick[] => (Array.isArray(b.keep) ? b.keep.filter(isPick) : [])
/** What we can offer this couple: worked out from their finished search by the same code that builds the paid plan. */
export const offerOn = (b: Row): Offer | null => (b.result ? offerOf(asResult(b), keepOf(b)) : null)
export const listKey = (town: string, state: string, cat: string, more = false) => `${town.toLowerCase()}|${state}|${cat}${more ? '|more' : ''}`
/** The second search, for lower prices, that comes with the plan. Null while any of it is still open. */
async function moreResult(q: Q, b: Row): Promise<BudgetResult | null> {
  const rows = (await q.query(`select category, status, data, updated_at from plan_town_lists where id=any($1::text[])`, [(b.categories as string[]).map((c) => listKey(b.town, b.state, c, true))])).rows
  if (rows.length < b.categories.length || rows.some((r) => !['ready', 'failed'].includes(r.status))) return null
  const oldest = Math.min(Date.now(), ...rows.map((r) => new Date(r.updated_at).getTime()))
  return { town: b.town, state: b.state, guests: b.guests, checkedOn: new Date(oldest).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }), rows: rows.map((r) => ({ category: r.category as Pick, vendors: r.status === 'ready' ? (r.data as Vendor[]) : null })) }
}
const same = (a: { town: string; state: string }, b: Row) => a.town.toLowerCase() === b.town.toLowerCase() && a.state === b.state

/** Opens the plan, making it on the first visit. Finished free searches for the same town are copied in once.
 *  `waiting` is a search still running, so the page can check back. `more` is a search whose lower-price round is not in yet. */
export async function openPlan(db: Db, v: Viewer, ents: Row[]): Promise<{ id: string; rev: number; plan: Workspace; waiting: string | null; more: string | null }> {
  return db.tx(async (q) => {
    await q.query(`select pg_advisory_xact_lock(hashtext($1))`, [`plan:${v.customerId ?? v.hash}`])
    let row = await find(q, v)
    const own = ents.filter((e) => WITH_PLAN.includes(e.tier)), order = row?.order_id ?? own.at(-1)!.order_id
    const sessions = [...new Set([v.hash, row?.session_hash, ...own.map((e) => e.session_hash)].filter(Boolean))]
    const asked = (await q.query(
      `select b.*, b.id in (select budget_id from plan_sessions where id_hash=any($1)) picked from plan_budgets b
       where b.status in ('sent','working') and (b.session_hash=any($1) or b.id in (select budget_id from plan_sessions where id_hash=any($1)) or ($2::text is not null and b.customer_id=$2)) order by b.created_at`, [sessions, v.customerId])).rows
    let plan = row ? parseWorkspace(row.data) : null, changed = false
    if (!plan) {
      const b = asked.filter((x) => x.picked).at(-1) ?? asked.at(-1)
      plan = newWorkspace(b ? { town: b.town, state: b.state, guests: b.guests, budgetCents: centsOf(b), date: b.wedding_date ?? '', categories: b.categories as Pick[], today: today() } : { today: today() }); changed = true
    }
    // Newest first, so the latest vendor details win when a couple searched twice. A plan with no town yet takes the first search's.
    for (const b of asked.filter((x) => x.status === 'sent' && x.result).reverse()) {
      if (plan.imported.includes(b.id)) continue
      if (!plan.town && !plan.options.length) plan = { ...plan, town: b.town, state: b.state, guests: b.guests }
      if (same(plan, b)) { plan = addResult(plan, asResult(b), b.id); changed = true }
    }
    // Built once, from the first free search that arrives with prices. After that every choice is theirs.
    const p0 = plan, from = plan.built ? undefined : asked.filter((x) => x.status === 'sent' && x.result && p0.imported.includes(x.id)).at(-1)
    if (from && active(p0).some((c) => pricedIn(p0, c.id).length)) { plan = buildWedding(withKeep(p0, keepOf(from))); changed = true }
    let more: string | null = null
    for (const b of asked.filter((x) => x.status === 'sent' && x.result && same(plan!, x) && plan!.imported.includes(x.id) && !plan!.imported.includes(`${x.id}-more`))) {
      const r = await moreResult(q, b)
      if (r) { plan = addResult(plan, r, `${b.id}-more`); changed = true } else more = b.id
    }
    if (!row) row = (await q.query(`insert into plan_workspaces(order_id,data) values($1,$2) returning *`, [order, JSON.stringify(plan)])).rows[0]
    else if (changed) row = (await q.query(`update plan_workspaces set data=$2, rev=rev+1, updated_at=now() where order_id=$1 returning *`, [order, JSON.stringify(plan)])).rows[0]
    const p = plan
    return { id: order, rev: row!.rev, plan, waiting: asked.find((b) => b.status === 'working' && (same(p, b) || (!p.town && !p.options.length)))?.id ?? null, more }
  })
}

/** Paid $27 plans that still have no vendors picked. An erased plan does not count: they emptied that one themselves. */
const UNBUILT = `select o.id, o.session_hash, o.paid_at, o.subtotal_cents, o.early_budget, o.early_done_at from plan_orders o join plan_entitlements e on e.order_id=o.id and e.status='active'
  where o.status='paid' and o.target='budget' and o.paid_at > now()-interval '30 days'
  and not exists(select 1 from plan_workspaces w join plan_orders p on p.id=w.order_id where (p.session_hash=o.session_hash or p.customer_id=o.customer_id) and jsonb_typeof(w.data->'built')='object')`
/** Builds each paid plan without waiting for the buyer to open it, then tells the owner about any still blank after half an hour. */
export async function buildPaid(db: Db, c: Config): Promise<{ built: number; blank: number; more: string[] }> {
  const todo = (await db.query(`${UNBUILT} order by o.paid_at limit 50`)).rows, out = { built: 0, blank: 0, more: [] as string[] }
  for (const o of todo) {
    let why = 'No finished price search is attached to this order.'
    try {
      const p = await openPlan(db, { hash: o.session_hash, customerId: null, email: null, attribution: {} }, [{ tier: 'budget', order_id: o.id, session_hash: o.session_hash }])
      if (p.plan.built) { out.built++; if (p.more) out.more.push(p.more); continue }
    } catch (e) { why = 'Building the plan failed.'; console.error('plan build: failed', o.id, String((e as Error).message).slice(0, 200)) }
    // Bought during the search: that has its own 24 hours, then an automatic refund.
    if ((o.early_budget && !o.early_done_at) || Date.now() - new Date(o.paid_at).getTime() < 30 * 60_000) continue
    out.blank++; console.error('plan build: PAID PLAN IS BLANK', o.id)
    await enqueue(db, { dedupe: `blank:${o.id}`, template: 'blank', to: c.alertEmail, orderId: o.id, payload: { order: o.id, why } })
  }
  return out
}

/** Saves only over the copy the browser started from, so two devices cannot quietly undo each other. */
export async function savePlan(db: Db, v: Viewer, id: string, rev: number, plan: Workspace): Promise<{ rev: number } | { conflict: { rev: number; plan: Workspace } } | null> {
  const mine = `order_id=$1 and exists(select 1 from plan_orders o where o.id=$1 and (o.session_hash=$2 or ($3::text is not null and o.customer_id=$3)))`
  const r = await db.query(`update plan_workspaces set data=$4, rev=rev+1, updated_at=now() where ${mine} and rev=$5 returning rev`, [id, v.hash, v.customerId, JSON.stringify(plan), rev])
  if (r.rows.length) return { rev: r.rows[0].rev }
  const now = (await db.query(`select rev, data from plan_workspaces where ${mine}`, [id, v.hash, v.customerId])).rows[0], data = now && parseWorkspace(now.data)
  return data ? { conflict: { rev: now.rev, plan: data } } : null
}

// The link in the budget email. It opens the couple's own numbers on another device. It never opens a purchase.
export const budgetToken = (c: Config, id: string) => sign({ k: 'budget', b: id, exp: Date.now() + 30 * 864e5 }, c.signingSecret)
export const readBudgetToken = (c: Config, t: unknown) => { const d = typeof t === 'string' && t.length < 400 ? unsign<{ k: string; b: string; exp: number }>(t, c.signingSecret) : null; return d?.k === 'budget' ? d.b : null }

/** One email per bill, about a week ahead. Only for couples who switched reminders on and still own the plan. */
export async function queueReminders(db: Db, day = today()): Promise<number> {
  const rows = (await db.query(
    `select w.order_id, w.data, c.id cid, c.email from plan_workspaces w join plan_orders o on o.id=w.order_id join plan_customers c on c.id=o.customer_id
     where w.data->>'reminders'='true' and exists(select 1 from plan_entitlements e where e.customer_id=c.id and e.status='active' and e.tier=any($1))`, [WITH_PLAN])).rows
  let n = 0
  for (const r of rows) {
    const plan = parseWorkspace(r.data); if (!plan) continue
    const due = bills(plan, day).filter((b) => !b.paidOn && b.due && b.option.status !== 'out' && daysBetween(day, b.due) >= 0 && daysBetween(day, b.due) <= 7).slice(0, 5)
    for (const b of due) if (await enqueue(db, { dedupe: `remind:${r.order_id}:${b.id}:${b.due}`, template: 'reminder', to: r.email, customerId: r.cid, payload: { vendor: b.option.name, label: b.label, cents: b.cents, due: b.due, owed: balance(b.option, plan.guests).owed } })) n++
  }
  return n
}
