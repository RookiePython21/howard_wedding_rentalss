// Wedding cost engine. Integer cents and basis points only; every line rounds once (half up).
// Isomorphic: used by the free report, the PDF, the emailed report and the tests.

export type Unit = 'per_person' | 'flat' | 'per_table' | 'hourly'
export type Inclusion = 'included' | 'excluded' | 'unknown' | 'inapplicable'
export type LineStatus = 'booked' | 'estimated' | 'unknown'
export interface Range { low: number; base: number; high: number }

export const CATEGORIES = [
  ['venue', 'Venue'], ['catering', 'Catering'], ['beverages', 'Beverages'], ['rentals', 'Rentals (chairs, linens)'],
  ['decor', 'Decor and florals'], ['photography', 'Photography'], ['video', 'Video'], ['music', 'Music'],
  ['attire', 'Attire'], ['beauty', 'Beauty'], ['stationery', 'Stationery'], ['dessert', 'Dessert'],
  ['transport', 'Transport'], ['officiant', 'Officiant'], ['coordination', 'Coordination'],
  ['weather', 'Weather backup'], ['misc', 'Miscellaneous'],
] as const
export type CategoryId = (typeof CATEGORIES)[number][0]
export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES) as Record<CategoryId, string>

/** Illustrative split of a budget, in basis points (sums to 10,000). These are spending targets the
 *  couple can edit, NOT market prices, and every surface labels them that way. */
export const ILLUSTRATIVE_SHARES: Record<CategoryId, number> = {
  venue: 2000, catering: 3000, beverages: 800, rentals: 400, decor: 800, photography: 900, video: 0, music: 400,
  attire: 600, beauty: 200, stationery: 150, dessert: 200, transport: 150, officiant: 100, coordination: 0, weather: 100, misc: 200,
}

// ---- Published rates -------------------------------------------------------------------------
export interface Rate {
  key: string; category: CategoryId; unit: Unit; range: Range
  geography: { level: 'local' | 'state' | 'national'; code: string }
  sourceName: string; sourceUrl: string; license: string; publicationApproved: boolean
  observedFrom: string; observedTo: string; sampleContext: string; lastReviewed: string; includes: string[]
}
/** Deliberately empty. No cost dataset has been cleared for publication, so the tool runs in budget
 *  allocation mode. Adding an approved row here is what turns estimates on. */
export const PUBLISHED_RATES: Rate[] = []

export function resolveRate(rates: Rate[], category: CategoryId, where: { local?: string; state?: string }): Rate | null {
  const ok = rates.filter((r) => r.category === category && r.publicationApproved && !!r.sourceUrl && !!r.license && validRange(r.range))
  return ok.find((r) => r.geography.level === 'local' && !!where.local && r.geography.code === where.local)
    ?? ok.find((r) => r.geography.level === 'state' && !!where.state && r.geography.code === where.state)
    ?? ok.find((r) => r.geography.level === 'national') ?? null
}

// ---- Inputs ----------------------------------------------------------------------------------
export interface Line {
  id: string; category: CategoryId; label: string; unit: Unit
  /** null = we do not know yet. Never shown as $0. */
  rate: Range | null
  hours?: number
  status: LineStatus
  inclusion: Inclusion
  minimumCents?: number
  feeEligible?: boolean
  taxable?: boolean
  source: string
  locked?: boolean
}
export interface Fee { id: string; label: string; bps: number; eligible: string[] }
export interface Plan {
  guests: number; seatsPerTable: number; targetCents: number | null; lines: Line[]; fees: Fee[]
  taxBps: number; contingencyBps: number; tipsCents: number; depositsPaidCents: number
}
export interface LineResult { id: string; quantity: number; amount: Range | null; shortfall: Range; counted: boolean; minimumBinds: boolean }
export interface PlanResult {
  lines: LineResult[]; subtotal: Range; fees: Range; tax: Range; contingency: Range; tips: number; total: Range
  gapCents: number | null; missing: string[]; complete: boolean; tables: number; owedCents: number
}

export const validRange = (r: Range) => [r.low, r.base, r.high].every((n) => Number.isSafeInteger(n) && n >= 0) && r.low <= r.base && r.base <= r.high
export const fixed = (cents: number): Range => ({ low: cents, base: cents, high: cents })
const zero = (): Range => fixed(0)
const add = (a: Range, b: Range): Range => ({ low: a.low + b.low, base: a.base + b.base, high: a.high + b.high })
const map = (a: Range, f: (n: number) => number): Range => ({ low: f(a.low), base: f(a.base), high: f(a.high) })
export const applyBps = (cents: number, bps: number) => Math.floor((cents * bps + 5000) / 10000)
export const tablesFor = (guests: number, seats: number) => Math.ceil(guests / seats)

export function validatePlan(p: Plan): string[] {
  const e: string[] = []
  if (!Number.isInteger(p.guests) || p.guests < 0 || p.guests > 5000) e.push('Guest count must be a whole number from 0 to 5,000.')
  if (!Number.isInteger(p.seatsPerTable) || p.seatsPerTable < 1) e.push('Seats per table must be at least 1.')
  if (p.targetCents !== null && (!Number.isSafeInteger(p.targetCents) || p.targetCents < 0)) e.push('Budget must be zero or more.')
  for (const [v, name] of [[p.taxBps, 'Tax'], [p.contingencyBps, 'Contingency'], ...p.fees.map((f) => [f.bps, f.label])] as [number, string][])
    if (!Number.isInteger(v) || v < 0 || v > 10000) e.push(`${name} must be between 0% and 100%.`)
  for (const l of p.lines) {
    if (l.rate && !validRange(l.rate)) e.push(`${l.label}: enter amounts of zero or more, with low no higher than high.`)
    if (l.minimumCents !== undefined && (!Number.isSafeInteger(l.minimumCents) || l.minimumCents < 0)) e.push(`${l.label}: minimum must be zero or more.`)
    if (l.hours !== undefined && !(l.hours >= 0 && l.hours <= 1000)) e.push(`${l.label}: hours must be zero or more.`)
  }
  if (p.tipsCents < 0 || p.depositsPaidCents < 0) e.push('Tips and deposits must be zero or more.')
  return e
}

const qty = (l: Line, p: Plan) =>
  l.unit === 'per_person' ? p.guests : l.unit === 'per_table' ? tablesFor(p.guests, p.seatsPerTable) : l.unit === 'hourly' ? l.hours ?? 0 : 1

export function calculate(p: Plan): PlanResult {
  const errors = validatePlan(p)
  if (errors.length) throw new RangeError(errors.join(' '))
  const lines = p.lines.map((l): LineResult => {
    const quantity = qty(l, p)
    const skipped = l.inclusion === 'included' || l.inclusion === 'inapplicable'
    if (skipped) return { id: l.id, quantity, amount: null, shortfall: zero(), counted: false, minimumBinds: false }
    if (!l.rate) return { id: l.id, quantity, amount: null, shortfall: zero(), counted: false, minimumBinds: false }
    const raw = map(l.rate, (r) => Math.round(r * quantity))
    const min = l.minimumCents ?? 0
    const shortfall = map(raw, (r) => Math.max(0, min - r)) // only the gap up to the contractual minimum
    return { id: l.id, quantity, amount: add(raw, shortfall), shortfall, counted: true, minimumBinds: shortfall.base > 0 }
  })
  const by = new Map(lines.map((l) => [l.id, l]))
  const sum = (ids: string[]) => [...new Set(ids)].reduce((s, id) => { const l = by.get(id); return l?.counted && l.amount ? add(s, l.amount) : s }, zero())
  const subtotal = sum(lines.map((l) => l.id))
  // A fee applies once to its own base; fees never stack on other fees.
  const fees = p.fees.reduce((s, f) => add(s, map(sum(f.eligible), (n) => applyBps(n, f.bps))), zero())
  const tax = map(sum(p.lines.filter((l) => l.taxable).map((l) => l.id)), (n) => applyBps(n, p.taxBps))
  const contingency = map(subtotal, (n) => applyBps(n, p.contingencyBps))
  const total = map(add(add(add(subtotal, fees), tax), contingency), (n) => n + p.tipsCents)
  const missing = p.lines.filter((l) => (l.inclusion === 'excluded' || l.inclusion === 'unknown') && (!l.rate || l.inclusion === 'unknown')).map((l) => l.id)
  return {
    lines, subtotal, fees, tax, contingency, tips: p.tipsCents, total,
    gapCents: p.targetCents === null ? null : total.base - p.targetCents,
    missing, complete: missing.length === 0, tables: tablesFor(p.guests, p.seatsPerTable),
    owedCents: Math.max(0, total.base - p.depositsPaidCents), // a deposit lowers what is owed, never the cost
  }
}

export interface Scenario { guests: number; totalCents: number; deltaCents: number; changed: { id: string; deltaCents: number }[]; unchanged: string[] }
export function guestScenarios(p: Plan, steps: number[] = [-20, 20]): Scenario[] {
  const now = calculate(p)
  return steps.map((d) => {
    const guests = Math.min(5000, Math.max(0, p.guests + d))
    const next = calculate({ ...p, guests })
    const changed: Scenario['changed'] = []; const unchanged: string[] = []
    next.lines.forEach((l, i) => {
      if (!l.counted) return
      const delta = l.amount!.base - now.lines[i].amount!.base
      if (delta) changed.push({ id: l.id, deltaCents: delta }); else unchanged.push(l.id)
    })
    return { guests, totalCents: next.total.base, deltaCents: next.total.base - now.total.base, changed, unchanged }
  })
}

/** Split a budget by shares so the parts always add back to the exact total (largest remainder). */
export function allocate(totalCents: number, shares: Record<string, number>): Record<string, number> {
  const sum = Object.values(shares).reduce((a, b) => a + b, 0)
  if (sum !== 10000) throw new RangeError('Shares must total 100%.')
  const parts = Object.entries(shares).map(([k, bps]) => ({ k, floor: Math.floor((totalCents * bps) / 10000), rem: (totalCents * bps) % 10000 }))
  let left = totalCents - parts.reduce((s, x) => s + x.floor, 0)
  for (const x of [...parts].sort((a, b) => b.rem - a.rem || a.k.localeCompare(b.k))) { if (left <= 0) break; x.floor++; left-- }
  return Object.fromEntries(parts.map((x) => [x.k, x.floor]))
}

// ---- Fee questions ---------------------------------------------------------------------------
export const FEE_CHECKS = [
  { id: 'setup', label: 'Setup', question: 'Who sets up the chairs and tables, and is that in the price?' },
  { id: 'teardown', label: 'Teardown and cleanup', question: 'Is teardown and cleanup included, and when must everyone be out?' },
  { id: 'chairs', label: 'Chairs and linens', question: 'Are chairs, tables and linens included for our full guest count?' },
  { id: 'minimum', label: 'Food or bar minimum', question: 'Is there a food or bar minimum, and what counts toward it?' },
  { id: 'overtime', label: 'Overtime', question: 'How many hours are included, and what does each extra hour cost?' },
  { id: 'service', label: 'Service charge', question: 'Which service charges are required, and what are they charged on?' },
  { id: 'rain', label: 'Weather backup', question: 'What happens if it rains, and does the backup space cost extra?' },
] as const
export type FeeId = (typeof FEE_CHECKS)[number]['id']
export const feeQuestions = (answers: Partial<Record<FeeId, Inclusion>>) => FEE_CHECKS.filter((f) => (answers[f.id] ?? 'unknown') === 'unknown')

export const quoteRequest = (guests: number) =>
  `Could you quote ${guests} guests with chairs, setup and cleanup included? Please separate required fees from refundable deposits.`
