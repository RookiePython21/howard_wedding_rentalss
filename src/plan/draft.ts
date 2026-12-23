// The free report's saved answers, and how they become a Plan. Isomorphic except the storage helpers.
import {
  allocate, CATEGORIES, CATEGORY_LABEL, fixed, ILLUSTRATIVE_SHARES,
  type CategoryId, type FeeId, type Inclusion, type Plan,
} from './engine.js'

export const DRAFT_VERSION = 1
export type QuoteBasis = 'total' | 'per_person'
export interface CategoryEntry { targetCents: number | null; quoteCents: number | null; basis: QuoteBasis; minimumCents: number | null; locked: boolean; booked: boolean; skip: boolean }
export interface Draft {
  version: number; updatedAt: string
  guests: number; guestsAssumed: boolean
  budgetCents: number; budgetAssumed: boolean
  seatsPerTable: number
  place: string; season: string; style: string
  /** YYYY-MM-DD, or empty. Only used for the countdown on this device. */
  date: string
  mustHaves: CategoryId[]
  categories: Record<CategoryId, CategoryEntry>
  fees: Partial<Record<FeeId, Inclusion>>
  serviceBps: number; taxBps: number; taxable: CategoryId[]; contingencyBps: number
}
/** Marked as provisional wherever they appear until the couple confirms them. */
export const PROVISIONAL = { guests: 100, budgetCents: 25_000_00 }

const entry = (targetCents: number): CategoryEntry => ({ targetCents, quoteCents: null, basis: 'total', minimumCents: null, locked: false, booked: false, skip: false })

export function newDraft(o: { guests?: number | null; budgetCents?: number | null } = {}): Draft {
  const budgetCents = o.budgetCents ?? PROVISIONAL.budgetCents
  const t = allocate(budgetCents, ILLUSTRATIVE_SHARES)
  return {
    version: DRAFT_VERSION, updatedAt: '', guests: o.guests ?? PROVISIONAL.guests, guestsAssumed: o.guests == null,
    budgetCents, budgetAssumed: o.budgetCents == null, seatsPerTable: 8, place: '', season: '', style: '', date: '', mustHaves: [],
    categories: Object.fromEntries(CATEGORIES.map(([id]) => [id, { ...entry(t[id]), skip: t[id] === 0 }])) as Draft['categories'],
    fees: {}, serviceBps: 0, taxBps: 0, taxable: [], contingencyBps: 0,
  }
}

/** New budget: re-split the open categories only. Locked, quoted and must-have lines never move. */
export function rebudget(d: Draft, budgetCents: number): Draft {
  const held = (id: CategoryId) => { const c = d.categories[id]; return c.locked || c.quoteCents !== null || d.mustHaves.includes(id) || c.skip }
  const open = CATEGORIES.map(([id]) => id).filter((id) => !held(id))
  const heldTotal = CATEGORIES.reduce((s, [id]) => (held(id) && !d.categories[id].skip ? s + (d.categories[id].targetCents ?? 0) : s), 0)
  const pool = Math.max(0, budgetCents - heldTotal)
  const weight = open.reduce((s, id) => s + (ILLUSTRATIVE_SHARES[id] || 100), 0)
  const next = { ...d.categories }
  let used = 0
  open.forEach((id, i) => {
    const t = i === open.length - 1 ? pool - used : Math.floor((pool * (ILLUSTRATIVE_SHARES[id] || 100)) / weight)
    used += t
    next[id] = { ...next[id], targetCents: t }
  })
  return { ...d, budgetCents, budgetAssumed: false, categories: next }
}

const FEE_COVERS: Partial<Record<FeeId, CategoryId>> = { chairs: 'rentals', rain: 'weather' }

export function draftToPlan(d: Draft): Plan {
  const lines: Plan['lines'] = CATEGORIES.map(([id]) => {
    const c = d.categories[id]
    const feeKey = (Object.keys(FEE_COVERS) as FeeId[]).find((k) => FEE_COVERS[k] === id)
    const covered = feeKey ? d.fees[feeKey] === 'included' || d.fees[feeKey] === 'inapplicable' : false
    const cents = c.quoteCents ?? c.targetCents
    return {
      id, category: id, label: CATEGORY_LABEL[id],
      unit: c.quoteCents !== null && c.basis === 'per_person' ? 'per_person' as const : 'flat' as const,
      rate: cents === null ? null : fixed(cents),
      status: c.booked ? 'booked' as const : cents === null ? 'unknown' as const : 'estimated' as const,
      inclusion: c.skip ? 'inapplicable' as const : covered ? 'included' as const : 'excluded' as const,
      minimumCents: c.minimumCents ?? undefined,
      taxable: d.taxable.includes(id),
      source: c.quoteCents !== null ? 'Your quote' : 'Spending target', locked: c.locked || d.mustHaves.includes(id),
    }
  })
  return {
    guests: d.guests, seatsPerTable: d.seatsPerTable, targetCents: d.budgetCents, lines,
    fees: d.serviceBps ? [{ id: 'service', label: 'Service charge', bps: d.serviceBps, eligible: ['catering', 'beverages'] }] : [],
    taxBps: d.taxable.length ? d.taxBps : 0, contingencyBps: d.contingencyBps, tipsCents: 0, depositsPaidCents: 0,
  }
}

export function assumptions(d: Draft): string[] {
  const a: string[] = []
  if (d.guestsAssumed) a.push(`Guest count of ${d.guests} is a placeholder. Change it when you know more.`)
  if (d.budgetAssumed) a.push('The budget is a placeholder, not a recommendation. Replace it with your own ceiling.')
  a.push('Spending targets split your budget by editable shares. They are not local prices.')
  if (!d.serviceBps) a.push('No service charge has been added. Ask each vendor.')
  if (!d.taxBps || !d.taxable.length) a.push('Sales tax is not included. Ask each vendor what is taxable.')
  return a
}

// ---- Validation for anything that comes from outside (file import, storage, API) --------------
const isCents = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= 1_000_000_000
const orNull = (v: unknown) => (isCents(v) ? v : null)
const text = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, ' ').slice(0, n) : '')
export function parseDraft(v: unknown): Draft | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  if (o.version !== DRAFT_VERSION || !Number.isInteger(o.guests) || o.guests < 0 || o.guests > 5000 || !isCents(o.budgetCents)) return null
  const d = newDraft({ guests: o.guests, budgetCents: o.budgetCents })
  d.guestsAssumed = !!o.guestsAssumed; d.budgetAssumed = !!o.budgetAssumed
  d.updatedAt = text(o.updatedAt, 40)
  if (Number.isInteger(o.seatsPerTable) && o.seatsPerTable >= 1 && o.seatsPerTable <= 50) d.seatsPerTable = o.seatsPerTable
  d.place = text(o.place, 40); d.season = text(o.season, 20); d.style = text(o.style, 30)
  if (typeof o.date === 'string' && /^20\d\d-\d\d-\d\d$/.test(o.date) && !Number.isNaN(Date.parse(o.date))) d.date = o.date
  const ids = CATEGORIES.map(([id]) => id)
  if (Array.isArray(o.mustHaves)) d.mustHaves = (o.mustHaves as CategoryId[]).filter((id, i, a) => ids.includes(id) && a.indexOf(id) === i).slice(0, 2)
  if (Array.isArray(o.taxable)) d.taxable = ids.filter((id) => o.taxable.includes(id))
  for (const id of ids) {
    const c = o.categories && typeof o.categories === 'object' ? o.categories[id] : null
    if (c && typeof c === 'object') d.categories[id] = {
      targetCents: orNull(c.targetCents), quoteCents: orNull(c.quoteCents), basis: c.basis === 'per_person' ? 'per_person' : 'total',
      minimumCents: orNull(c.minimumCents), locked: !!c.locked, booked: !!c.booked, skip: !!c.skip,
    }
  }
  const states: Inclusion[] = ['included', 'excluded', 'unknown', 'inapplicable']
  for (const k of ['setup', 'teardown', 'chairs', 'minimum', 'overtime', 'service', 'rain'] as FeeId[])
    if (o.fees && states.includes(o.fees[k])) d.fees[k] = o.fees[k]
  for (const k of ['serviceBps', 'taxBps', 'contingencyBps'] as const) if (Number.isInteger(o[k]) && o[k] >= 0 && o[k] <= 10000) d[k] = o[k]
  return d
}

/** Portable snapshot for the paid workbook companion: category IDs, values and flags only. */
export function snapshot(d: Draft) {
  return {
    kind: 'hwr-plan-snapshot', version: 1, guests: d.guests, budgetCents: d.budgetCents,
    categories: CATEGORIES.map(([id, label]) => ({ id, label, targetCents: d.categories[id].skip ? 0 : d.categories[id].targetCents, quoteCents: quoteTotal(d, id), booked: d.categories[id].booked })),
  }
}
export function quoteTotal(d: Draft, id: CategoryId): number | null {
  const c = d.categories[id]
  if (c.quoteCents === null || c.skip) return null
  return Math.max(c.basis === 'per_person' ? c.quoteCents * d.guests : c.quoteCents, c.minimumCents ?? 0)
}
/** Tab-separated rows that paste straight into Plan!C6:D22 of the workbook. */
export const pasteRows = (d: Draft) => snapshot(d).categories.map((c) => [c.targetCents === null ? '' : c.targetCents / 100, c.quoteCents === null ? '' : c.quoteCents / 100].join('\t')).join('\n')
