// Delivery news from Resend: delivered, bounced or marked as spam. Signed with the Svix scheme.
import { createHmac } from 'node:crypto'
import type { Config } from './config.js'
import type { Db } from './db.js'
import { enqueue } from './mail.js'
import { safeEqual } from './security.js'

export function signedByResend(raw: string, h: Headers, secret: string, now = Date.now()): boolean {
  const id = h.get('svix-id'), at = h.get('svix-timestamp'), sigs = h.get('svix-signature')
  if (!secret || !id || !at || !sigs || !(Math.abs(now / 1000 - Number(at)) < 300)) return false
  const want = createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${at}.${raw}`).digest('base64')
  return sigs.split(' ').some((s) => s.startsWith('v1,') && safeEqual(s.slice(3), want))
}
export async function mailEvent(db: Db, c: Config, e: { type?: string; data?: { email_id?: string; bounce?: { type?: string } } }): Promise<void> {
  const what = ({ 'email.delivered': 'delivered', 'email.bounced': 'bounced', 'email.complained': 'complained' } as Record<string, string>)[e.type ?? '']
  if (!what || typeof e.data?.email_id !== 'string') return
  // A complaint or bounce is never replaced by a late "delivered".
  const m = (await db.query(`update plan_mail set delivery=case when delivery in ('bounced','complained') and $2='delivered' then delivery else $2 end where provider_id=$1 returning id, template, dedupe, customer_id`, [e.data.email_id, what])).rows[0]
  if (!m?.customer_id || what === 'delivered') return
  if (what === 'complained' || !/transient|temporary/i.test(e.data.bounce?.type ?? '')) {
    await db.query(`insert into plan_suppressed(email,reason) select email, $2 from plan_customers where id=$1 on conflict do nothing`, [m.customer_id, what])
    await db.query(`update plan_mail set status='canceled', payload=null where customer_id=$1 and commercial and status in ('queued','retry')`, [m.customer_id])
  }
  if (m.template === 'budget' && what === 'bounced') {
    const b = (await db.query(`select id, town, state, created_at from plan_budgets where 'budget:'||id=$1`, [m.dedupe])).rows[0]
    if (b) await enqueue(db, { dedupe: `late:${b.id}`, template: 'late', to: c.alertEmail, payload: { id: b.id, town: b.town, state: b.state, asked: new Date(b.created_at).toISOString(), mail: 'bounced, so the address may be mistyped' } })
  }
}
