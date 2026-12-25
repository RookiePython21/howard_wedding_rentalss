// Town budget: what a couple can pick, and how posted vendor prices become a range. Used by the page, the server and the tests.
export const PICKS = [
  ['venues', 'Venue'], ['caterers', 'Catering'], ['photographers', 'Photographer'], ['djs', 'DJ'], ['florists', 'Flowers'],
  ['cakes', 'Cake'], ['beauty', 'Hair and makeup'], ['officiants', 'Officiant'], ['rentals', 'Tables and chairs'],
] as const
export type Pick = (typeof PICKS)[number][0]
export const PICK_LABEL = Object.fromEntries(PICKS) as Record<Pick, string>
export const isPick = (v: unknown): v is Pick => PICKS.some(([id]) => id === v)
export const STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ')
export const cleanTown = (v: unknown): string | null => {
  const t = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').replace(/’/g, "'") : ''
  return /^\p{L}[\p{L} .'-]{1,49}$/u.test(t) ? t : null
}

export interface Vendor {
  name: string; town: string; state: string; website: string; phone: string | null
  /** The price in the vendor's own terms, what it covers and where it is posted. Null when they post none. */
  price: string | null; covers: string | null; pricePage: string | null
  /** The same price as numbers, in dollars. */
  low: number | null; high: number | null; unit: 'flat' | 'per_guest'
}
/** What this vendor's posted price comes to for this guest count. A posted range counts as its middle. */
export const vendorCost = (v: Vendor, guests: number): number | null =>
  v.low === null ? null : ((v.low + (v.high ?? v.low)) / 2) * (v.unit === 'per_guest' ? guests : 1)

export const SPREAD = 1000
export interface Row { mean: number; low: number; high: number; priced: number }
/** Owner's rule (2026-12-23): the mean of the list, less $1,000 to plus $1,000. The low end never goes below the
 *  cheapest price we found, so a $900 DJ list cannot read "-$100". No posted prices means no range. */
export function budgetRow(vendors: Vendor[], guests: number): Row | null {
  const costs = vendors.map((v) => vendorCost(v, guests)).filter((n): n is number => n !== null)
  if (!costs.length) return null
  const mean = costs.reduce((a, b) => a + b, 0) / costs.length, ten = (n: number) => Math.round(n / 10) * 10
  return { mean: ten(mean), low: ten(Math.max(mean - SPREAD, Math.min(...costs))), high: ten(mean + SPREAD), priced: costs.length }
}
export const budgetTotal = (rows: (Row | null)[]) => rows.reduce<{ mean: number; low: number; high: number; counted: number }>((t, r) => (r ? { mean: t.mean + r.mean, low: t.low + r.low, high: t.high + r.high, counted: t.counted + 1 } : t), { mean: 0, low: 0, high: 0, counted: 0 })
export const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`
export const span = (r: { low: number; high: number }) => `${dollars(r.low)} to ${dollars(r.high)}`

/** A finished search, kept with the request so the page, the email and the paid planner all show the same numbers. */
export interface BudgetResult { town: string; state: string; guests: number; checkedOn: string; budgetCents?: number | null; date?: string; rows: { category: Pick; vendors: Vendor[] | null }[] }
export interface Summary { town: string; state: string; guests: number; checkedOn: string; budget: number | null; rows: { category: Pick; range: Row | null; found: number }[]; total: ReturnType<typeof budgetTotal> }
export function summarize(r: BudgetResult): Summary {
  const rows = r.rows.map((x) => ({ category: x.category, range: budgetRow(x.vendors ?? [], r.guests), found: x.vendors?.length ?? 0 }))
  return { town: r.town, state: r.state, guests: r.guests, checkedOn: r.checkedOn, budget: r.budgetCents == null ? null : r.budgetCents / 100, rows, total: budgetTotal(rows.map((x) => x.range)) }
}
/** Where the estimate sits against the couple's own budget. "Over" is only ever said when the average really is over. */
export type Verdict = { kind: 'over' | 'close' | 'under'; by: number } | { kind: 'unknown'; by: 0 }
export function verdict(s: Summary): Verdict {
  if (s.budget === null || !s.total.counted) return { kind: 'unknown', by: 0 }
  const gap = s.total.mean - s.budget, left = s.budget - s.total.mean
  return gap > 0 ? { kind: 'over', by: gap } : { kind: s.total.high > s.budget ? 'close' : 'under', by: left }
}
