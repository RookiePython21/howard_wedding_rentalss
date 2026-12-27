// Builds the couple's wedding: one real vendor for each thing they need, inside their number. The offer page, the emails
// and the paid plan all run this same code on the same vendors, so what we promise is what opens after payment.
// Posted prices only. Nothing is guessed: a thing nobody posts a price for is named as missing, never counted as $0.
import type { BudgetResult, Pick } from './budget.js'
import { active, addResult, isBooked, newWorkspace, optionCost, type Category, type Option, type Workspace } from './workspace.js'

/** We try to leave this share of the budget free, because tax, tips and fees are not in posted prices. */
export const CUSHION = 0.1
/** Without a price for one of these, a total would mean very little. */
const BIG: string[] = ['venues', 'caterers']

export interface Priced { option: Option; cents: number }
/** Every vendor we can price for this many guests, cheapest first. A place we know is too small is left out. */
export const pricedIn = (w: Workspace, cat: string, guests = w.guests): Priced[] =>
  w.options.filter((o) => o.cat === cat && o.status !== 'out' && (o.capacity === null || o.capacity >= guests)).flatMap((option) => { const cents = optionCost(option, guests).total; return cents === null ? [] : [{ option, cents }] })
    .sort((a, b) => a.cents - b.cents || a.option.name.localeCompare(b.option.name))
const bookedCost = (w: Workspace, cat: string, guests: number) => w.options.filter((o) => o.cat === cat && o.status === 'booked').reduce((s, o) => s + (optionCost(o, guests).total ?? 0), 0)

interface Slot { cat: Category; list: Priced[]; want: number; at: number }
/** Starts each thing at a typical local price. If that is too much, the things they can bend on come down first. What they
 *  will not give up comes down last, and only if the wedding does not fit any other way. */
function choose(w: Workspace): { slots: Slot[]; total: number } {
  const kept = (s: Slot) => s.cat.priority === 'must'
  let total = 0
  const slots = active(w).flatMap((cat): Slot[] => {
    if (isBooked(w, cat.id)) { total += bookedCost(w, cat.id, w.guests); return [] }
    const list = pricedIn(w, cat.id); if (!list.length) return []
    const mean = list.reduce((s, x) => s + x.cents, 0) / list.length
    const want = list.reduce((b, x, i) => (Math.abs(x.cents - mean) < Math.abs(list[b].cents - mean) ? i : b), 0)
    total += list[want].cents; return [{ cat, list, want, at: want }]
  })
  if (w.budgetCents === null) return { slots, total }
  const max = w.budgetCents, aim = Math.round(max * (1 - CUSHION))
  const lower = (which: Slot[], to: number) => {
    while (total > to) {
      const s = which.filter((x) => x.at > 0).sort((a, b) => (b.list[b.at].cents - b.list[b.at - 1].cents) - (a.list[a.at].cents - a.list[a.at - 1].cents))[0]
      if (!s) return
      total += s.list[s.at - 1].cents - s.list[s.at].cents; s.at--
    }
  }
  lower(slots.filter((s) => !kept(s)), aim); lower(slots.filter(kept), max)
  // Big steps down can overshoot, so give back whatever still fits. What they will not give up goes first.
  for (const [group, to] of [[slots.filter(kept), max], [slots.filter((s) => !kept(s)), aim]] as const)
    for (const s of group) for (let i = s.want; i > s.at; i--) { const more = s.list[i].cents - s.list[s.at].cents; if (total + more <= to) { total += more; s.at = i; break } }
  return { slots, total }
}

/** Picks one vendor for each thing and sets the amounts to match. Booked vendors are never touched. */
export function buildWedding(w: Workspace): Workspace {
  const { slots } = choose(w), pick = new Map(slots.map((s) => [s.cat.id, s.list[s.at]]))
  return { ...w, built: Object.fromEntries([...pick].map(([c, p]) => [c, p.option.id])),
    cats: w.cats.map((c) => (!c.on ? c : isBooked(w, c.id) ? { ...c, allocCents: bookedCost(w, c.id, w.guests) } : { ...c, allocCents: pick.get(c.id)?.cents ?? null })),
    options: w.options.map((o) => { const p = pick.get(o.cat); if (o.status === 'chosen' && isBooked(w, o.cat)) return { ...o, status: 'open' as const }; return !p || o.status === 'out' || o.status === 'booked' ? o : { ...o, status: p.option.id === o.id ? 'chosen' as const : 'open' as const } }) }
}
/** Puts one other vendor in the plan. */
export const swapTo = (w: Workspace, id: string): Workspace => {
  const o = w.options.find((x) => x.id === id); if (!o) return w
  const cents = optionCost(o, w.guests).total
  return { ...w, cats: w.cats.map((c) => (c.id === o.cat ? { ...c, allocCents: cents } : c)), options: w.options.map((x) => (x.cat !== o.cat || x.status === 'booked' || x.status === 'out' ? x : { ...x, status: x.id === id ? 'chosen' as const : 'open' as const })) }
}
/** The vendors to try next, best stand-in first: the closest price that does not cost more, then the closest above it. */
export function backups(w: Workspace, cat: string): Priced[] {
  const list = pricedIn(w, cat), now = list.find((x) => x.option.status === 'chosen' || x.option.status === 'booked'), rest = list.filter((x) => x !== now)
  return now ? [...rest.filter((x) => x.cents <= now.cents).reverse(), ...rest.filter((x) => x.cents > now.cents)] : rest
}

/** nobudget: we need their number. thin: too few posted prices to promise anything. short: even the lowest prices go over. */
export type State = 'fits' | 'short' | 'thin' | 'nobudget'
export interface Line { cat: string; label: string; cents: number; kept: boolean }
export interface Offer {
  state: State; town: string; guests: number; budget: number | null; keep: Pick[]
  /** What the built wedding comes to, in cents. When it does not fit, the lowest total we could find. */ total: number
  lines: Line[]; asked: number; /** Things with no posted price. */ missing: string[]
  /** Things they would not give up that still had to come down. */ squeezed: string[]
  /** How much less this is than the average of the same vendors. */ saves: number
  /** Things with another vendor that also keeps the total inside their number. */ backups: number; /** The biggest guest list that fits, when theirs does not. */ guestsThatFit: number | null; /** Leaving out any one of these makes it fit. */ drop: string[]
}
export function offerFor(w0: Workspace, keep: Pick[]): Offer {
  const w = withKeep(w0, keep), { slots, total } = choose(w), cats = active(w), missing = cats.filter((c) => !isBooked(w, c.id) && !pricedIn(w, c.id).length)
  const floor = (guests: number, skip = '') => cats.filter((c) => c.id !== skip).reduce((s, c) => s + (pricedIn(w, c.id, guests)[0]?.cents ?? 0), 0)
  const booked = cats.filter((c) => isBooked(w, c.id)).length, thin = slots.length + booked < Math.max(2, cats.length * 0.6) || missing.some((c) => BIG.includes(c.id)), over = w.budgetCents !== null && total > w.budgetCents
  const state: State = thin ? 'thin' : w.budgetCents === null ? 'nobudget' : over ? 'short' : 'fits'
  let fit: number | null = null
  if (state === 'short') for (let g = Math.floor((w.guests - 1) / 5) * 5; g >= 10; g -= 5) if (floor(g) <= w.budgetCents!) { fit = g; break }
  const mean = slots.reduce((s, x) => s + x.list.reduce((n, p) => n + p.cents, 0) / x.list.length, 0)
  return { state, town: w.town, guests: w.guests, budget: w.budgetCents, keep, total, asked: cats.length, missing: missing.map((c) => c.label), saves: Math.max(0, Math.round(mean - total)), backups: slots.filter((s) => s.list.some((x, i) => i !== s.at && (w.budgetCents === null || total - s.list[s.at].cents + x.cents <= w.budgetCents))).length,
    lines: slots.map((s) => ({ cat: s.cat.id, label: s.cat.label, cents: s.list[s.at].cents, kept: s.cat.priority === 'must' })), squeezed: slots.filter((s) => s.cat.priority === 'must' && s.at < s.want).map((s) => s.cat.label),
    guestsThatFit: fit, drop: state === 'short' ? cats.filter((c) => c.priority !== 'must' && pricedIn(w, c.id).length && floor(w.guests, c.id) <= w.budgetCents!).map((c) => c.label) : [] }
}
export const withKeep = (w: Workspace, keep: string[]): Workspace => ({ ...w, cats: w.cats.map((c) => ({ ...c, priority: keep.includes(c.id) ? 'must' as const : c.priority === 'must' ? 'nice' as const : c.priority })) })
/** The plan a finished free search turns into, before anything is picked. */
export const startPlan = (r: BudgetResult, id: string, today: string): Workspace =>
  addResult(newWorkspace({ town: r.town, state: r.state, guests: r.guests, budgetCents: r.budgetCents ?? null, date: r.date, categories: r.rows.map((x) => x.category), today }), r, id)
export const offerOf = (r: BudgetResult, keep: Pick[]): Offer => offerFor(startPlan(r, 'x', r.checkedOn), keep)
