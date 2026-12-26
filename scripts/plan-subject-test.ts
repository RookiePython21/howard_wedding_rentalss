// Results of the subject line test. Reads only. node --env-file=<env> --import tsx scripts/plan-subject-test.ts
import { pgDb } from '../server/plan/db.js'
import { subjectTest } from '../server/plan/admin.js'
console.table(await subjectTest(pgDb(process.env.PLAN_DATABASE_URL!))); process.exit(0)
