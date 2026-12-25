// Optional consent-based sequence. Off unless PLAN_FOLLOWUPS_ENABLED=yes. Every send re-checks
// consent, ownership, pending payments, the 24-hour gap and the three-message stop.
import type { Config } from './config.js'
import type { Db } from './db.js'
import { sign } from './security.js'
import { enqueue, type Template } from './mail.js'
import { highestTier } from '../../src/plan/catalog.js'

const FREE: [Template, number][] = [['free_1', 2], ['free_2', 30], ['free_3', 60]]
export const CONSENT_PURPOSE = 'marketing_email'
export const CONSENT_TEXT_VERSION = '2026-12-22: Email me wedding planning tips and offers from Howard Wedding Rentals.'

export async function queueFollowups(db: Db, c: Config, now = new Date()): Promise<number> {
  if (!c.followupsEnabled || !c.postalAddress) return 0
  const people = (await db.query(
    `select c.id, c.email, k.granted_at from plan_customers c join plan_consents k on k.customer_id=c.id and k.purpose=$1 and k.withdrawn_at is null`, [CONSENT_PURPOSE])).rows
  let n = 0
  for (const p of people) {
    n += await db.tx(async (q) => {
      await q.query(`select id from plan_customers where id=$1 for update`, [p.id])
      const ok = (await q.query(`select 1 from plan_consents where customer_id=$1 and purpose=$2 and withdrawn_at is null`, [p.id, CONSENT_PURPOSE])).rows.length
      const promo = (await q.query(`select count(*)::int n, max(coalesce(sent_at,created_at)) last from plan_mail where customer_id=$1 and commercial`, [p.id])).rows[0]
      const orders = (await q.query(`select o.status, o.target, o.paid_at, o.created_at, o.return_path, e.status ent from plan_orders o left join plan_entitlements e on e.order_id=o.id where o.customer_id=$1 or o.session_hash in (select id_hash from plan_sessions where customer_id=$1)`, [p.id])).rows
      if (!ok || promo.n >= 3 || (promo.last && now.getTime() - new Date(promo.last).getTime() < 24 * 3600e3)) return 0
      const hours = (d: string | Date) => (now.getTime() - new Date(d).getTime()) / 3600e3
      if (orders.some((o) => o.status === 'processing')) return 0
      const tier = highestTier(orders.filter((o) => o.ent === 'active').map((o) => o.target))
      if (tier === 'complete' || tier === 'budget') return 0 // no message written for budget planner owners yet
      const abandoned = orders.find((o) => ['open', 'expired'].includes(o.status) && hours(o.created_at) >= 3 && hours(o.created_at) < 48)
      const lastPaid = orders.filter((o) => o.paid_at).map((o) => o.paid_at).sort().at(-1)
      const report = (await q.query(`select coalesce(sent_at,created_at) at, guests from (select sent_at, created_at, null::int guests from plan_mail where customer_id=$1 and template='report' order by id limit 1) x`, [p.id])).rows[0]
      const wanted: Template[] = abandoned ? ['abandoned']
        : tier === 'planner' ? (hours(lastPaid) >= 24 ? ['planner_1'] : [])
        : tier === 'venue' ? (hours(lastPaid) >= 24 ? ['kit_1'] : [])
        : report ? FREE.filter(([, h]) => hours(report.at) >= h).map(([t]) => t) : []
      for (const template of wanted) {
        const queued = await enqueue(q, { dedupe: `${template}:${p.id}`, template, to: p.email, customerId: p.id,
          payload: { unsubscribe: sign({ k: 'unsub', c: p.id, exp: now.getTime() + 365 * 86400e3 }, c.signingSecret), returnPath: abandoned?.return_path } })
        if (queued) return 1
      }
      return 0
    })
  }
  return n
}
