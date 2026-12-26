// Where each signup came from, kept for good, and which signup each order belongs to.
// An order's own `attribution` is the last click before paying, often one of our emails. `first_touch` is what first found the couple.
import type { Db, Q, Row } from './db.js'
import { cleanAttribution } from './security.js'

type Attr = Record<string, string>
export const isEmail = (a: Attr | null | undefined) => a?.utm_medium === 'email'
/** A paid ad. A Facebook click ID alone is not proof: Facebook adds one to ordinary posts too. */
export const isAd = (a: Attr | null | undefined) => /^(paid|cpc|ppc)/i.test(a?.utm_medium ?? '')
const some = (a: Attr | null | undefined): a is Attr => !!a && Object.keys(a).length > 0

/** First signup wins. Asking for another budget, or coming back through an email, never changes the source. */
export async function saveLead(q: Q, l: { customerId: string; session: string; how: 'budget' | 'report'; clicked?: unknown; optedOut?: boolean }) {
  const s = (await q.query(`select attribution, created_at from plan_sessions where id_hash=$1`, [l.session])).rows[0]
  const clicked = cleanAttribution(l.clicked), saved = (s?.attribution ?? {}) as Attr
  const from = l.optedOut ? {} : some(clicked) && !isEmail(clicked) ? clicked : some(saved) ? saved : clicked
  await insert(q, l.customerId, l.session, l.how, from, s?.created_at ?? null, null)
}
async function insert(q: Q, customerId: string, session: string | null, how: string, from: Attr, seen: Date | null, at: Date | null): Promise<boolean> {
  const { fbclid: _drop, ...keep } = from // the click ID stays with the browser session; reports do not need it
  return (await q.query(`insert into plan_leads(customer_id,session_hash,how,attribution,first_seen_at,signed_up_at) values($1,$2,$3,$4,least($5::timestamptz,coalesce($6::timestamptz,now())),coalesce($6::timestamptz,now())) on conflict do nothing returning customer_id`,
    [customerId, session, how, JSON.stringify(keep), seen, at])).rows.length > 0
}

/** A corrected email address takes the signup with it. The old address keeps its own only if it has other business with us. */
export async function moveLead(q: Q, from: string, to: string, alone: boolean) {
  await q.query(`insert into plan_leads(customer_id,session_hash,how,attribution,first_seen_at,signed_up_at) select $2,session_hash,how,attribution,first_seen_at,signed_up_at from plan_leads where customer_id=$1 on conflict do nothing`, [from, to])
  if (alone) await q.query(`delete from plan_leads where customer_id=$1`, [from])
}

/** Finds the signup behind an order. Runs when checkout opens and again when it is paid, because the paying email is known only then.
 *  Best evidence first: the buyer's own email, the email they clicked, this browser's signup, the budget link they opened. */
export async function linkOrder(q: Q, orderId: string) {
  const o = (await q.query(`select o.customer_id, o.session_hash, o.attribution, s.attribution saved, s.budget_id from plan_orders o join plan_sessions s on s.id_hash=o.session_hash where o.id=$1`, [orderId])).rows[0]
  if (!o) return
  const mail = isEmail(o.attribution) && o.attribution.utm_source === 'hwr' ? /^m(\d{1,15})$/.exec(o.attribution.utm_term ?? '')?.[1] ?? null : null
  const lead = (await q.query(
    `select l.customer_id, l.attribution from plan_leads l join (
       select $1::text id, 1 rank union all select customer_id, 2 from plan_mail where id=$2::bigint
       union all select customer_id, 3 from plan_leads where session_hash=$3 union all select customer_id, 4 from plan_budgets where id=$4
     ) c on c.id=l.customer_id order by c.rank, l.signed_up_at desc limit 1`, [o.customer_id, mail, o.session_hash, o.budget_id])).rows[0] as Row | undefined
  // Bought without signing up first: the last click counts, unless that was our own email.
  const first: Attr = lead ? lead.attribution : some(o.attribution) && !isEmail(o.attribution) ? o.attribution : some(o.saved) && !isEmail(o.saved) ? o.saved : {}
  const { fbclid: _drop, ...keep } = first
  await q.query(`update plan_orders set lead_id=$2, first_touch=$3 where id=$1`, [orderId, lead?.customer_id ?? null, JSON.stringify(keep)])
}

/** Signups and orders from before this record existed. Safe to run twice. */
export async function backfillLeads(db: Db): Promise<{ leads: number; fromAds: number; orders: number }> {
  return db.tx(async (q) => {
    const people = (await q.query(
      `select c.id, b.session_hash, b.created_at budget_at, s.created_at seen, s.attribution saved, r.at report_at, k.at consent_at,
         (select e.attribution from plan_events e where e.session_hash=b.session_hash and e.created_at<=b.created_at and e.attribution<>'{}'::jsonb and coalesce(e.attribution->>'utm_medium','')<>'email' order by e.created_at desc limit 1) clicked
       from plan_customers c
       left join lateral (select session_hash, created_at from plan_budgets where customer_id=c.id order by created_at limit 1) b on true
       left join plan_sessions s on s.id_hash=b.session_hash
       left join lateral (select min(created_at) at from plan_mail where customer_id=c.id and template in ('report','budget')) r on true
       left join lateral (select min(granted_at) at from plan_consents where customer_id=c.id) k on true
       where not exists(select 1 from plan_leads l where l.customer_id=c.id) and (b.created_at is not null or r.at is not null or k.at is not null)`)).rows
    let leads = 0, fromAds = 0
    for (const p of people) {
      const at = new Date(Math.min(...[p.budget_at, p.report_at, p.consent_at].filter(Boolean).map((d) => new Date(d).getTime())))
      const from: Attr = some(p.clicked) ? p.clicked : some(p.saved) && !isEmail(p.saved) ? p.saved : {}
      if (await insert(q, p.id, p.session_hash ?? null, p.budget_at ? 'budget' : 'report', from, p.seen ?? null, at)) { leads++; if (isAd(from)) fromAds++ }
    }
    const orders = (await q.query(`select id from plan_orders where first_touch is null`)).rows
    for (const o of orders) await linkOrder(q, o.id)
    return { leads, fromAds, orders: orders.length }
  })
}
