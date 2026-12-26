// Records the source of signups and orders from before 2026-12-26. Prints counts only. Run plan-migrate.ts first.
// Dry run:  node --env-file=<env> --import tsx scripts/plan-leads-backfill.ts        For real: add --go
import { pgDb } from '../server/plan/db.js'
import { backfillLeads } from '../server/plan/leads.js'
const db = pgDb(process.env.PLAN_DATABASE_URL!), go = process.argv.includes('--go')
class Undo extends Error {}
let done: unknown
try {
  await db.tx(async (q) => { done = await backfillLeads({ ...q, query: q.query.bind(q), tx: (fn) => fn(q) }); if (!go) throw new Undo() })
} catch (e) { if (!(e instanceof Undo)) throw e }
console.log(go ? 'Saved:' : 'Dry run, nothing saved. Would save:', done); process.exit(0)
