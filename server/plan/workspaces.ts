// The paid budget and vendor planner on the server: who may open which plan, bringing in the free budget, saving, reminders.
import type { Config } from './config.js'
import type { Db, Q, Row } from './db.js'
import type { Viewer } from './orders.js'
import { enqueue } from './mail.js'
import { sign, unsign } from './security.js'
import type { BudgetResult, Pick } from '../../src/plan/budget.js'
import { TIER_ORDER, hasPlan } from '../../src/plan/catalog.js'
import { addResult, balance, bills, daysBetween, newWorkspace, parseWorkspace, type Workspace } from '../../src/plan/workspace.js'

export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
const WITH_PLAN = TIER_ORDER.filter(hasPlan)

/** A plan belongs to an order. The viewer sees it from the browser that paid, or after proving the email. Never by typing an address. */
const find = async (q: Q, v: Viewer): Promise<Row | undefined> => (await q.query(
  `select w.*, o.session_hash from plan_workspaces w join plan_orders o on o.id=w.order_id where o.session_hash=$1 or ($2::text is not null and o.customer_id=$2) order by w.updated_at desc, w.order_id limit 1`, [v.hash, v.customerId])).rows[0]

const asResult = (b: Row): BudgetResult => ({ ...(b.result as BudgetResult), budgetCents: centsOf(b), date: b.wedding_date ?? '' })
const centsOf = (b: Row): number | null => (b.budget_cents === null ? null : Number(b.budget_cents)) // pg returns bigint as text
const same = (a: { town: string; state: string }, b: Row) => a.town.toLowerCase() === b.town.toLowerCase() && a.state === b.state

/** Opens the plan, making it on the first visit. Finished free searches for the same town are copied in once.
 *  `waiting` is a search still running, so the page can check back. */
export async function openPlan(db: Db, v: Viewer, ents: Row[]): Promise<{ id: string; rev: number; plan: Workspace; waiting: string | null }> {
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
    if (!row) row = (await q.query(`insert into plan_workspaces(order_id,data) values($1,$2) returning *`, [order, JSON.stringify(plan)])).rows[0]
    else if (changed) row = (await q.query(`update plan_workspaces set data=$2, rev=rev+1, updated_at=now() where order_id=$1 returning *`, [order, JSON.stringify(plan)])).rows[0]
    const p = plan
    return { id: order, rev: row!.rev, plan, waiting: asked.find((b) => b.status === 'working' && same(p, b))?.id ?? null }
  })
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
