// Puts people who ticked the tips box before the notice existed into the email series, starting now. Prints counts only.
// Dry run:  node --env-file=<env> --import tsx scripts/plan-enroll.ts        For real: add --go --expect <number>
import { pgDb } from '../server/plan/db.js'
import { CONSENT_PURPOSE, CONSENT_TEXT_VERSION } from '../server/plan/followups.js'

const db = pgDb(process.env.PLAN_DATABASE_URL!), go = process.argv.includes('--go'), expect = Number(process.argv[process.argv.indexOf('--expect') + 1])
const OURS = `c.email like '%@howardweddingrentals.com'`
const who = `from plan_customers c join plan_consents k on k.customer_id=c.id and k.purpose=$1 and k.withdrawn_at is null and k.text_version=$2 where exists(select 1 from plan_budgets b where b.customer_id=c.id and b.status='sent') and not (${OURS})`
const n = (await db.query(`select count(distinct c.id)::int n, min(k.granted_at) first, max(k.granted_at) last ${who}`, [CONSENT_PURPOSE, CONSENT_TEXT_VERSION])).rows[0]
const skipped = (await db.query(`select count(*)::int n from plan_customers c where not (${OURS}) and not exists(select 1 from plan_consents k where k.customer_id=c.id)`)).rows[0].n
console.log(`Ticked the box and got their budget: ${n.n} (signed up ${n.first?.toISOString()} to ${n.last?.toISOString()}). Never ticked it, left out: ${skipped}`)
if (!go) console.log('Dry run. Nothing changed.')
else if (n.n !== expect) { console.log(`Stopped: expected ${expect}, found ${n.n}.`); process.exit(1) }
else console.log('Enrolled:', (await db.query(`insert into plan_enrollments(customer_id,source,started_at) select distinct c.id, 'existing', now() ${who} on conflict do nothing returning customer_id`, [CONSENT_PURPOSE, CONSENT_TEXT_VERSION])).rows.length)
process.exit(0)
