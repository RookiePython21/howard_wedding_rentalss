// How many real free budgets the $27 plan can be sold to, by outcome. Reads only. Prints counts and totals, never people.
// node --env-file=<env> --import tsx scripts/plan-offer-check.ts
import { pgDb } from '../server/plan/db.js'
import { offerOf } from '../src/plan/build.js'
import type { BudgetResult } from '../src/plan/budget.js'

const db = pgDb(process.env.PLAN_DATABASE_URL!), own = /ottomarq|howardwedding|logan|test|example/i
const rows = (await db.query(`select distinct on (b.customer_id) b.*, c.email from plan_budgets b join plan_customers c on c.id=b.customer_id where b.result is not null order by b.customer_id, b.created_at desc`)).rows.filter((r) => !own.test(r.email))
const n: Record<string, number> = {}, fits: object[] = [], short: object[] = []
let noNumber = 0, noNumberThin = 0
for (const r of rows) {
  const o = offerOf({ ...(r.result as BudgetResult), budgetCents: r.budget_cents === null ? null : Number(r.budget_cents) }, [])
  n[o.state] = (n[o.state] ?? 0) + 1
  if (r.budget_cents === null) { noNumber++; if (o.state === 'thin') noNumberThin++ }
  const row = { budget: (o.budget ?? 0) / 100, total: Math.round(o.total / 100), saves: Math.round(o.saves / 100), guests: o.guests, things: `${o.lines.length} of ${o.asked}`, backups: o.backups, fitGuests: o.guestsThatFit, missing: o.missing.join(',') }
  if (o.state === 'fits') fits.push(row)
  if (o.state === 'short') short.push(row)
}
console.log(rows.length, 'people', n, 'gave no number:', noNumber, 'of those too few prices:', noNumberThin)
console.table(fits); console.table(short); process.exit(0)
