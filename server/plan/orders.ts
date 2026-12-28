import type Stripe from 'stripe'
import type { Config } from './config.js'
import type { Db, Q, Row } from './db.js'
import { newId } from './security.js'
import { enqueue } from './mail.js'
import { linkOrder } from './leads.js'
import { offerOn } from './workspaces.js'
import { CURRENCY, highestTier, isTier, TIERS, type OwnedTier, type Tier } from '../../src/plan/catalog.js'

export type StripeLike = Pick<Stripe, 'checkout' | 'webhooks' | 'charges' | 'refunds'>
export interface Viewer { hash: string; customerId: string | null; email: string | null; attribution: Row }

/** What this browser may open: its own paid orders, plus everything under an email it has proved.
 *  Typing someone's address at checkout never unlocks that person's other purchases. */
export async function entitlements(q: Q, v: Viewer): Promise<Row[]> {
  return (await q.query(
    `select e.*, o.session_hash, c.email from plan_entitlements e join plan_orders o on o.id=e.order_id join plan_customers c on c.id=e.customer_id
     where e.status='active' and (o.session_hash=$1 or ($2::text is not null and e.customer_id=$2)) order by e.created_at`, [v.hash, v.customerId])).rows
}
export const ownedTier = (rows: Row[]): OwnedTier => highestTier(rows.map((r) => r.tier).filter(isTier))

export async function upsertCustomer(q: Q, email: string): Promise<string> {
  const r = await q.query(`insert into plan_customers(id,email) values($1,$2) on conflict(email) do update set email=excluded.email returning id`, [newId('cus'), email])
  return r.rows[0].id
}

export class Mismatch extends Error {}

/** Applies the current state of a Checkout Session, read fresh from Stripe, exactly once. */
export async function applySession(db: Db, stripe: StripeLike, c: Config, sessionId: string, receipt?: { id: string; type: string }): Promise<string> {
  const s = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent.latest_charge.balance_transaction'] })
  const orderId = s.metadata?.plan_order_id ?? s.client_reference_id
  if (!orderId || s.metadata?.app !== 'hwr_plan') return 'ignored' // e.g. a printed-stationery order on the same account
  return db.tx(async (q) => {
    if (receipt && !(await q.query(`insert into plan_event_receipts(id,type) values($1,$2) on conflict do nothing returning id`, [receipt.id, receipt.type])).rows.length) return 'duplicate'
    const o = (await q.query(`select * from plan_orders where id=$1 for update`, [orderId])).rows[0]
    if (!o) throw new Error('Order is not saved yet; Stripe should retry') // non-2xx, so the event comes back
    if (o.checkout_id && o.checkout_id !== s.id) throw new Mismatch('Checkout Session does not match the order')
    if (!o.checkout_id) await q.query(`update plan_orders set checkout_id=$2, checkout_url=$3 where id=$1`, [o.id, s.id, s.url])
    if (['paid', 'refunded', 'partially_refunded', 'disputed'].includes(o.status)) return 'already_final'
    if (s.payment_status !== 'paid') {
      const status = s.status === 'expired' ? 'expired' : receipt?.type === 'checkout.session.async_payment_failed' ? 'failed' : s.status === 'complete' ? 'processing' : null
      if (status) await q.query(`update plan_orders set status=$2 where id=$1`, [o.id, status])
      return status ?? 'open'
    }
    const tax = s.total_details?.amount_tax ?? 0
    const net = (s.amount_total ?? -1) - tax
    if (s.mode !== 'payment' || s.currency !== CURRENCY || net !== o.subtotal_cents || s.livemode !== c.live || !isTier(o.target)) {
      await q.query(`update plan_orders set status='review', review='Paid amount, currency or mode did not match the order' where id=$1`, [o.id])
      return 'review'
    }
    const email = s.customer_details?.email?.trim().toLowerCase()
    if (!email) { await q.query(`update plan_orders set status='review', review='Paid with no email address' where id=$1`, [o.id]); return 'review' }
    const customerId = await upsertCustomer(q, email)
    const pi = s.payment_intent as Stripe.PaymentIntent | null
    const charge = pi?.latest_charge as Stripe.Charge | null | undefined
    const bt = charge?.balance_transaction as Stripe.BalanceTransaction | null | undefined
    const before = highestTier((await q.query(`select tier from plan_entitlements where customer_id=$1 and status='active'`, [customerId])).rows.map((r) => r.tier))
    const dup = before && TIERS[before].rank >= TIERS[o.target as Tier].rank
    await q.query(
      `update plan_orders set status='paid', paid_at=now(), customer_id=$2, paid_cents=$3, tax_cents=$4, fee_cents=$5, payment_intent=$6, livemode=$7, review=$8 where id=$1`,
      [o.id, customerId, s.amount_total, tax, bt?.fee ?? null, pi?.id ?? null, s.livemode, dup ? `Duplicate: this email already owned ${before}` : o.review])
    await linkOrder(q, o.id)
    await q.query(`insert into plan_entitlements(order_id,customer_id,tier,status) values($1,$2,$3,'active') on conflict(order_id) do nothing`, [o.id, customerId, o.target])
    // Bought while the free search was still running: the receipt says the vendors are on their way.
    const waiting = o.early_budget ? (await q.query(`select 1 from plan_budgets where id=$1 and status='working'`, [o.early_budget])).rows.length > 0 : false
    await enqueue(q, { dedupe: `receipt:${o.id}`, template: 'receipt', to: email, customerId, orderId: o.id, payload: { tier: o.target, orderId: o.id, subtotalCents: o.subtotal_cents, taxCents: tax, paidCents: s.amount_total, waiting } })
    await q.query(
      `insert into plan_events(dedupe,name,session_hash,order_id,sku,creative,value_cents,attribution) values($1,'payment_confirmed',$2,$3,$4,$5,$6,$7) on conflict do nothing`,
      [`paid:${o.id}`, o.session_hash, o.id, o.target, o.attribution?.utm_content ?? null, o.subtotal_cents, JSON.stringify(o.attribution ?? {})])
    return 'paid'
  })
}

export async function applyCharge(db: Db, stripe: StripeLike, chargeId: string, receipt: { id: string; type: string }): Promise<string> {
  const ch = await stripe.charges.retrieve(chargeId)
  const pi = typeof ch.payment_intent === 'string' ? ch.payment_intent : ch.payment_intent?.id
  return db.tx(async (q) => {
    const o = (await q.query(`select * from plan_orders where payment_intent=$1 for update`, [pi ?? ''])).rows[0]
    if (!o) {
      if (ch.metadata?.app === 'hwr_plan') throw new Error('Payment is not saved yet; Stripe should retry')
      return 'ignored'
    }
    if (!(await q.query(`insert into plan_event_receipts(id,type) values($1,$2) on conflict do nothing returning id`, [receipt.id, receipt.type])).rows.length) return 'duplicate'
    const setEnt = (status: string) => q.query(`update plan_entitlements set status=$2, updated_at=now() where order_id=$1`, [o.id, status])
    if (receipt.type.startsWith('charge.dispute.')) {
      await q.query(`update plan_orders set status='disputed', review='Dispute: review the credit chain by hand' where id=$1`, [o.id])
      return 'review'
    }
    const full = ch.amount_refunded >= ch.amount
    // Later purchases that were priced with credit from this one make the right answer a judgement call.
    const builtOn = (await q.query(
      `select 1 from plan_orders x join plan_entitlements e on e.order_id=x.id where e.status='active' and x.id<>$1 and x.prior=$2 and (x.customer_id=$3 or x.session_hash=$4) limit 1`,
      [o.id, o.target, o.customer_id, o.session_hash])).rows.length > 0
    const review = !full ? 'Partial refund: access kept, review by hand' : builtOn ? 'Refunded, but a later upgrade used its credit: review by hand' : null
    await q.query(`update plan_orders set refunded_cents=$2, status=$3, review=coalesce($4,review) where id=$1`, [o.id, ch.amount_refunded, full ? 'refunded' : 'partially_refunded', review])
    if (full) await setEnt('refunded')
    await q.query(`insert into plan_events(dedupe,name,session_hash,order_id,sku,creative,value_cents,attribution) values($1,'refund',$2,$3,$4,$5,$6,$7) on conflict do nothing`,
      [`refund:${o.id}:${ch.amount_refunded}`, o.session_hash, o.id, o.target, o.attribution?.utm_content ?? null, -(ch.amount_refunded - o.refunded_cents), JSON.stringify(o.attribution ?? {})])
    return review ? 'review' : 'refunded'
  })
}

/** The $27 plan can be bought before the free search is done, with one promise: no plan we can price, no charge. This keeps it.
 *  An order is settled once, when a search of theirs can be priced, or when it is refunded. Safe to run twice at the same time. */
export const EARLY_HOURS = 24 // a search that is not done by then counts as one we could not build
export async function refundUnbuilt(db: Db, stripe: StripeLike, c: Config): Promise<number> {
  const orders = (await db.query(`select o.*, k.email, o.paid_at < now()-make_interval(hours=>$1) overdue from plan_orders o join plan_customers k on k.id=o.customer_id where o.status='paid' and o.early_budget is not null and o.early_done_at is null order by o.paid_at limit 20`, [EARLY_HOURS])).rows
  let n = 0
  for (const o of orders) {
    const settle = (review: string | null = null) => db.query(`update plan_orders set early_done_at=now(), review=coalesce($2,review) where id=$1`, [o.id, review])
    const tell = (why: string) => enqueue(db, { dedupe: `refundfail:${o.id}`, template: 'refundfail', to: c.alertEmail, orderId: o.id, payload: { order: o.id, why } })
    const searches = (await db.query(`select * from plan_budgets where id=$1 or session_hash=$2 order by created_at`, [o.early_budget, o.session_hash])).rows
    const done = searches.filter((b) => b.status === 'sent'), offers = done.map(offerOn)
    if (offers.some((x) => x && x.state !== 'thin')) { await settle(); continue }
    if (searches.some((b) => b.status === 'working') && !o.overdue) continue
    // They already used this payment toward a bigger product, so a person has to work out the right amount.
    if ((await db.query(`select 1 from plan_orders x where x.status='paid' and x.id<>$1 and x.prior=$2 and (x.customer_id=$3 or x.session_hash=$4)`, [o.id, o.target, o.customer_id, o.session_hash])).rows.length) { await settle('Could not build the plan, and a later upgrade used its credit: refund by hand'); await tell('They upgraded after buying, so please work out the refund by hand.'); continue }
    try { await stripe.refunds.create({ payment_intent: o.payment_intent, metadata: { app: 'hwr_plan', plan_order_id: o.id, why: 'plan_not_built' } }, { idempotencyKey: `unbuilt:${o.id}` }) } catch (e) {
      if ((e as { code?: string }).code !== 'charge_already_refunded') { console.error('plan refund: failed', o.id, String((e as Error).message).slice(0, 200)); await tell('Stripe did not accept the refund. We keep trying.'); continue }
    }
    await settle('Refunded automatically: we could not build the plan')
    const town = (done.at(-1) ?? searches.at(-1))?.town ?? null
    await enqueue(db, { dedupe: `refund:${o.id}`, template: 'refund', to: o.email, customerId: o.customer_id, orderId: o.id, payload: { cents: o.paid_cents, town, found: done.length > 0 } })
    n++
  }
  return n
}

/** Catches anything a missed webhook left behind. */
export async function reconcile(db: Db, stripe: StripeLike, c: Config, limit = 25) {
  const rows = (await db.query(
    `select id, checkout_id from plan_orders where checkout_id is not null and status in ('open','processing') and created_at < now() - interval '10 minutes' and created_at > now() - interval '30 days' order by created_at limit $1`, [limit])).rows
  const out: Record<string, number> = {}
  for (const r of rows) {
    const k = await applySession(db, stripe, c, r.checkout_id).catch(() => 'error')
    out[k] = (out[k] ?? 0) + 1
  }
  return out
}
