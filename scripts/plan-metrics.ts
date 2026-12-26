// CAC, days from signup to sale and the rest, in the terminal. Reads only, unless --sync-spend first fetches ad spend from Meta.
// node --env-file=<env> --import tsx scripts/plan-metrics.ts [--sync-spend]
import { pgDb } from '../server/plan/db.js'
import { config } from '../server/plan/config.js'
import { metrics, metricTables } from '../server/plan/metrics.js'
import { syncAdSpend } from '../server/plan/adspend.js'
const c = config(), db = pgDb(c.databaseUrl)
if (process.argv.includes('--sync-spend')) console.log('Ad spend rows read from Meta:', await syncAdSpend(db, c, 90))
for (const [title, rows] of metricTables(await metrics(db, c))) { console.log(`\n${title}`); if (rows.length) console.table(rows); else console.log('None.') }
process.exit(0)
