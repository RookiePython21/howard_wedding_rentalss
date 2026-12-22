// Creates the plan_* tables. Only adds; never drops. node --env-file=.env --import tsx scripts/plan-migrate.ts
import { migrate, pgDb } from '../server/plan/db.js'
const url = process.env.PLAN_DATABASE_URL
if (!url) throw new Error('Set PLAN_DATABASE_URL first.')
await migrate(pgDb(url)); console.log('plan_* tables are ready'); process.exit(0)
