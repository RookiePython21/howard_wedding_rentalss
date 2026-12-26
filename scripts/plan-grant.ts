// Opens the wedding website for one account at no charge, so the owner can try it before it goes on sale.
// PLAN_DATABASE_URL=... node --import tsx scripts/plan-grant.ts --email someone@example.com        shows what it would do
// Add --go to do it. Safe to run again: it never makes a second one.
import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import type { Q } from '../server/plan/db.js'
import { upsertCustomer } from '../server/plan/orders.js'
import { cleanEmail, newId } from '../server/plan/security.js'

export async function grantWebsite(q: Q, email: string, session?: string): Promise<'already' | 'granted'> {
  const cid = await upsertCustomer(q, email)
  if ((await q.query(`select 1 from plan_entitlements where customer_id=$1 and tier='website' and status='active'`, [cid])).rows.length) return 'already'
  const hash = session ?? randomBytes(32).toString('hex'), id = newId('ord')
  if (!session) await q.query(`insert into plan_sessions(id_hash) values($1)`, [hash])
  // browser_reported_at is filled in so no ad platform is ever told about a sale that did not happen.
  await q.query(`insert into plan_orders(id,customer_id,session_hash,idempotency_key,target,currency,subtotal_cents,status,return_path,paid_at,browser_reported_at) values($1,$2,$3,$4,'website','usd',0,'paid','/plan/my-plan',now(),now())`, [id, cid, hash, `grant-${id}`])
  await q.query(`insert into plan_entitlements(order_id,customer_id,tier,status) values($1,$2,'website','active')`, [id, cid])
  return 'granted'
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { pgDb } = await import('../server/plan/db.js'), email = cleanEmail(process.argv[process.argv.indexOf('--email') + 1]); if (!email) throw new Error('Add --email.')
  const db = pgDb(process.env.PLAN_DATABASE_URL!); if (!process.argv.includes('--go')) console.log('Dry run. Add --go to open the website for this account.'); else console.log(await db.tx((q) => grantWebsite(q, email)))
  process.exit(0)
}
