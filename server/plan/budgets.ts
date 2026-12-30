// The free town budget: takes a request, finds vendors in the background, then emails the budget.
// Results are kept per town and category for 30 days, so the next couple in that town costs nothing.
import type { Config } from './config.js'
import type { Db, Q } from './db.js'
import { drainMail, enqueue } from './mail.js'
import type { FindVendors } from './vendors.js'
import { budgetToken, listKey, offerOn, WITH_PLAN } from './workspaces.js'
import { sign } from './security.js'
import { moveLead } from './leads.js'
import { NOTICE_VERSION } from '../../src/plan/notice.js'
import type { Offer } from '../../src/plan/build.js'
import type { Wait } from '../../src/plan/gets.js'
import { summarize, vendorCost, type BudgetResult, type Pick, type Summary, type Vendor } from '../../src/plan/budget.js'

export interface BudgetDeps {
  db: Db; config: Config; findVendors: FindVendors | null
  /** Starts a fresh run for a budget whose searches were cut off. One run cannot outlive its server call. */
  resume?: (id: string) => Promise<unknown>
  /** How long one run may search, in milliseconds. */
  runMs?: number
}
export const LATE_MIN = 30 // minutes. After this a budget goes out with what we have, and names what is missing
export const FRESH_DAYS = 30
const LEASE = 330 // seconds. A search is stopped at 270, so an older one has died
const RESERVE = 0.9 // dollars held for each search until its real cost is known. Highest seen on this model: $0.95 with the wider search
const held = (d: BudgetDeps) => d.findVendors?.reserve ?? RESERVE
const MAX_TRIES = 2

type Claim = { spendId: number } | 'ready' | 'busy' | 'failed' | 'capped'
async function claim(d: BudgetDeps, town: string, state: string, cat: Pick, more: boolean): Promise<Claim> {
  const id = listKey(town, state, cat, more)
  return d.db.tx(async (q) => {
    await q.query(`select pg_advisory_xact_lock(hashtext('plan-town-lists'))`) // one at a time, so the daily limit holds
    await q.query(`insert into plan_town_lists(id,town,state,category) values($1,$2,$3,$4) on conflict do nothing`, [id, town, state, cat])
    const r = (await q.query(`select *, updated_at > now()-make_interval(days=>$2) fresh, updated_at > now()-interval '20 hours' recent, lease_until > now() leased from plan_town_lists where id=$1`, [id, FRESH_DAYS])).rows[0]
    if (r.status === 'ready' && r.fresh) return 'ready'
    if (r.status === 'working' && r.leased) return 'busy'
    const tries = r.recent && r.status !== 'ready' ? r.attempts : 0
    if (tries >= MAX_TRIES) { if (r.status !== 'failed') await q.query(`update plan_town_lists set status='failed' where id=$1`, [id]); return 'failed' }
    const spent = Number((await q.query(`select coalesce(sum(usd),0) s from plan_ai_spend where created_at > now()-interval '24 hours'`)).rows[0].s)
    if (spent + held(d) > d.config.budgetDailyUsd) return 'capped'
    await q.query(`update plan_town_lists set status='working', attempts=$2, lease_until=now()+make_interval(secs=>$3), updated_at=now() where id=$1`, [id, tries + 1, LEASE])
    return { spendId: (await q.query(`insert into plan_ai_spend(what,usd) values($1,$2) returning id`, [id, held(d)])).rows[0].id as number }
  })
}

/** True when this run was cut off before the list was settled, so another run must carry on. */
async function fill(d: BudgetDeps, town: string, state: string, cat: Pick, signal: AbortSignal, t0: number, more = false): Promise<boolean> {
  for (;;) {
    const c = await claim(d, town, state, cat, more)
    if (typeof c === 'string') return false // done, or another run has it, or the daily limit is reached
    const id = listKey(town, state, cat, more); let usd = 0
    try {
      // The second round skips everyone the free list already has.
      const known = more ? (((await d.db.query(`select data from plan_town_lists where id=$1`, [listKey(town, state, cat)])).rows[0]?.data ?? []) as Vendor[]) : null, costs = (known ?? []).map((v) => vendorCost(v, 100)).filter((n): n is number => n !== null)
      const vendors = await d.findVendors!({ town, state, category: cat, signal, ...(known ? { skip: known.map((v) => v.website), usual: costs.length ? costs.reduce((a, n) => a + n, 0) / costs.length : null } : {}), onSpend: (n) => { usd += n } })
      await d.db.query(`update plan_town_lists set status='ready', data=$2, attempts=0, lease_until=null, updated_at=now() where id=$1`, [id, JSON.stringify(vendors)])
      await d.db.query(`update plan_ai_spend set usd=$2 where id=$1`, [c.spendId, usd])
      return false
    } catch (e) {
      console.error('plan budget: search failed', cat, String((e as Error).message).slice(0, 200))
      // A stopped search may have cost more than was reported, so the held amount stays if it is higher.
      await d.db.query(`update plan_ai_spend set usd=$2 where id=$1`, [c.spendId, signal.aborted ? Math.max(usd, held(d)) : usd])
      // Running out of time is not a failed search, so it does not use up a try.
      if (signal.aborted) { await d.db.query(`update plan_town_lists set status='queued', attempts=greatest(attempts-1,0), lease_until=null, updated_at=now() where id=$1`, [id]); return true }
      const left = (await d.db.query(`update plan_town_lists set status=case when attempts>=$2 then 'failed' else 'queued' end, lease_until=null, updated_at=now() where id=$1 returning status`, [id, MAX_TRIES])).rows[0]
      if (Date.now() - t0 > 90_000) return left.status === 'queued'
    }
  }
}

const listsFor = async (q: Q, b: any) => (await q.query(`select category, status, data, lease_until > now() leased from plan_town_lists where id = any($1::text[])`, [b.categories.map((c: string) => listKey(b.town, b.state, c))])).rows // eslint-disable-line @typescript-eslint/no-explicit-any

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
/** `b` is the budget row with its customer's email. */
async function queueMail(q: Q, d: BudgetDeps, b: Row, result: BudgetResult): Promise<string> {
  const key = `budget:${b.id}`, tips = (await q.query(`select 1 from plan_consents where customer_id=$1 and withdrawn_at is null and text_version=$2`, [b.customer_id, NOTICE_VERSION])).rows.length > 0
  // Someone who already owns the plan gets a link to it, not a pitch. Too few prices means a refund is coming, so that says neither.
  const offer = offerOn({ ...b, result }), owned = offer?.state !== 'thin' && (await q.query(`select 1 from plan_entitlements e join plan_orders o on o.id=e.order_id where e.status='active' and e.tier=any($1) and (e.customer_id=$2 or o.session_hash=$3) limit 1`, [WITH_PLAN, b.customer_id, b.session_hash])).rows.length > 0
  await enqueue(q, { dedupe: key, template: 'budget', to: b.email, customerId: b.customer_id, payload: { ...result, budgetCents: b.budget_cents === null ? null : Number(b.budget_cents), offer, owned, token: budgetToken(d.config, b.id), ...(tips ? { unsubscribe: sign({ k: 'unsub', c: b.customer_id, exp: Date.now() + 365 * 864e5 }, d.config.signingSecret) } : {}) } })
  return key
}

/** Moves a budget to a corrected address. If it already went out, it is sent again. The caller has checked that this browser asked for it. */
export async function readdress(d: BudgetDeps, id: string, customerId: string): Promise<void> {
  const again = await d.db.tx(async (q) => {
    const was = (await q.query(`select * from plan_budgets where id=$1 for update`, [id])).rows[0]
    if (!was || was.customer_id === customerId) return null
    await q.query(`update plan_budgets set customer_id=$2 where id=$1`, [id, customerId])
    // The wrong address may belong to a stranger, so it leaves the tips list unless it has a budget or order of its own.
    const alone = (await q.query(`select 1 where not exists(select 1 from plan_budgets where customer_id=$1) and not exists(select 1 from plan_orders where customer_id=$1)`, [was.customer_id])).rows.length > 0
    await moveLead(q, was.customer_id, customerId, alone)
    if (alone) {
      await q.query(`delete from plan_consents where customer_id=$1 and withdrawn_at is null`, [was.customer_id])
      await q.query(`delete from plan_enrollments where customer_id=$1`, [was.customer_id])
    }
    await q.query(`update plan_mail set dedupe=dedupe||':was:'||id, status=case when status in ('queued','retry') then 'canceled' else status end where dedupe=$1`, [`budget:${id}`])
    if (was.status !== 'sent' || !was.result) return null // still searching: it goes to the new address when it is done
    const b = (await q.query(`select b.*, c.email from plan_budgets b join plan_customers c on c.id=b.customer_id where b.id=$1`, [id])).rows[0]
    return queueMail(q, d, b, was.result as BudgetResult)
  })
  if (again) await drainMail(d.db, d.config, 1, again)
}

/** Sends every waiting budget in this town whose lists are all settled. Marked and queued together, so it goes out once. */
async function finish(d: BudgetDeps, town: string, state: string) {
  const waiting = (await d.db.query(`select id from plan_budgets where status='working' and lower(town)=lower($1) and state=$2`, [town, state])).rows
  for (const { id } of waiting) {
    const dedupe = await d.db.tx(async (q) => {
      const b = (await q.query(`select b.*, c.email, b.created_at < now()-make_interval(mins=>$2) late from plan_budgets b join plan_customers c on c.id=b.customer_id where b.id=$1 and b.status='working' for update of b`, [id, LATE_MIN])).rows[0]
      if (!b) return null
      const lists = await listsFor(q, b), at = (c: string) => lists.find((l) => l.category === c)
      const open = b.categories.filter((c: string) => !['ready', 'failed'].includes(at(c)?.status))
      if (open.length && (!b.late || open.some((c: string) => at(c)?.status === 'working' && at(c)?.leased))) return null // late or not, wait for a search that is running right now
      if (!b.categories.some((c: string) => at(c)?.status === 'ready')) return null // nothing worked: keep trying instead of sending an empty budget
      const rows = b.categories.map((c: Pick) => ({ category: c, vendors: at(c)?.status === 'ready' ? (at(c)!.data as Vendor[]) : null }))
      const result: BudgetResult = { town: b.town, state: b.state, guests: b.guests, rows, checkedOn: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }) }
      await q.query(`update plan_budgets set status='sent', sent_at=now(), result=$2 where id=$1`, [id, JSON.stringify(result)])
      return queueMail(q, d, b, result)
    })
    if (dedupe) await drainMail(d.db, d.config, 1, dedupe)
  }
}

export async function runBudget(d: BudgetDeps, id: string): Promise<void> {
  const b = (await d.db.query(`select * from plan_budgets where id=$1 and status='working'`, [id])).rows[0]
  if (!b) return
  await finish(d, b.town, b.state) // everything may be in already, or the couple has waited long enough
  if (!d.findVendors || (await d.db.query(`select status from plan_budgets where id=$1`, [id])).rows[0]?.status !== 'working') return
  const t0 = Date.now(), signal = AbortSignal.timeout(d.runMs ?? 270_000)
  // Each finished list may complete an email, so check after every one.
  const cut = await Promise.all(b.categories.map(async (c: Pick) => { const more = await fill(d, b.town, b.state, c, signal, t0); await finish(d, b.town, b.state); return more }))
  const now = (await d.db.query(`select status, created_at > now()-make_interval(mins=>$2) young from plan_budgets where id=$1`, [id, LATE_MIN + 10])).rows[0]
  if (cut.includes(true) && now?.status === 'working' && now.young) await d.resume?.(id)
}

/** The buyer's second search, for lower prices. Shared by town for 30 days like the first one, and held to the same daily limit. */
export async function runMore(d: BudgetDeps, id: string): Promise<void> {
  const b = (await d.db.query(`select * from plan_budgets where id=$1 and status='sent'`, [id])).rows[0]
  if (!b || !d.findVendors?.second) return
  const t0 = Date.now(), signal = AbortSignal.timeout(d.runMs ?? 270_000)
  await Promise.all(b.categories.map((c: Pick) => fill(d, b.town, b.state, c, signal, t0, true)))
}

/** Pass a null session only after checking access another way. */
export async function budgetStatus(d: BudgetDeps, id: string, session: string | null) {
  const b = (await d.db.query(`select * from plan_budgets where id=$1 and ($2::text is null or session_hash=$2)`, [id, session])).rows[0]
  if (!b) return null
  const lists = await listsFor(d.db, b)
  // Idle means nothing is running for this couple, so a fresh run should be started.
  return { status: b.status as string, done: lists.filter((l) => l.status === 'ready').length, total: b.categories.length as number, idle: b.status === 'working' && !lists.some((l) => l.status === 'working' && l.leased) }
}

/** The numbers behind the offer: this browser's latest free budget, once it is done. */
export interface Latest { status: string; id: string; summary: Summary | null; offer: Offer | null; /** A search that is still running: what we already know about it. */ wait: Wait | null }
export async function latestSummary(d: BudgetDeps, session: string): Promise<Latest | null> {
  const b = (await d.db.query(`select b.* from plan_sessions s join plan_budgets b on b.id=s.budget_id where s.id_hash=$1`, [session])).rows[0]
  return b ? { id: b.id, status: b.status, summary: b.result ? summarize({ ...(b.result as BudgetResult), budgetCents: b.budget_cents === null ? null : Number(b.budget_cents) }) : null, offer: offerOn(b), wait: b.status === 'working' ? { town: b.town, guests: b.guests, budget: b.budget_cents === null ? null : Number(b.budget_cents), cats: b.categories as Pick[] } : null } : null
}

/** Every scheduled run: pick up anything left over, then forget old requests. */
export async function budgetUpkeep(d: BudgetDeps): Promise<string[]> {
  // A buyer's answers stay until they are in the plan, and until the second search is in too when there is one.
  await d.db.query(`delete from plan_budgets b where created_at < now()-interval '30 days' and not (created_at > now()-interval '1 year' and exists(select 1 from plan_orders o where o.session_hash=b.session_hash and o.paid_at is not null and o.target<>'venue')
    and not exists(select 1 from plan_workspaces w join plan_orders o on o.id=w.order_id where o.session_hash=b.session_hash and (not $1 or w.data->'imported' @> to_jsonb(b.id||'-more'))))`, [!!d.findVendors?.second])
  await d.db.query(`delete from plan_ai_spend where created_at < now()-interval '400 days'`)
  return (await d.db.query(`select id from plan_budgets where status='working' order by created_at limit 10`)).rows.map((r) => r.id)
}

/** Tells the owner, once per budget, when a couple has waited over an hour or their email could not be sent. */
export async function alertLate(d: BudgetDeps): Promise<number> {
  const rows = (await d.db.query(`select b.id, b.town, b.state, b.created_at, m.status mail from plan_budgets b left join plan_mail m on m.dedupe='budget:'||b.id
    where b.created_at between now()-interval '30 days' and now()-interval '1 hour' and (b.status='working' or m.status in ('queued','retry','sending','failed')) order by b.created_at limit 20`)).rows
  let n = 0
  for (const r of rows) if (await enqueue(d.db, { dedupe: `late:${r.id}`, template: 'late', to: d.config.alertEmail, payload: { id: r.id, town: r.town, state: r.state, asked: new Date(r.created_at).toISOString(), mail: r.mail } })) n++
  return n
}
