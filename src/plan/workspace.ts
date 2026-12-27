// The paid budget and vendor planner: its data and every sum it shows. Isomorphic: the page, the server and the tests
// use this file. Rules: money is whole cents, an unknown price or fee is never counted as $0, and nothing is guessed.
import { PICK_LABEL, PICKS, STATES, cleanTown, isPick, vendorCost, type BudgetResult, type Pick, type Vendor } from './budget.js'

export type Priority = 'must' | 'nice' | 'flexible'
export const PRIORITY: Record<Priority, string> = { must: 'Must have', nice: 'Nice to have', flexible: 'Flexible' }
/** How sure we are of a price. Only a "quoted" or "signed" price came to the couple from the vendor. */
export type Basis = 'posted' | 'guess' | 'quoted' | 'signed'
export const BASIS: Record<Basis, string> = { posted: 'Posted online', guess: 'Your estimate', quoted: 'Vendor quote', signed: 'Signed price' }
export type Status = 'open' | 'chosen' | 'booked' | 'out'
export const STATUS: Record<Status, string> = { open: 'Considering', chosen: 'Top pick', booked: 'Booked', out: 'Ruled out' }
export type FeeState = 'unknown' | 'included' | 'extra' | 'none'
export const FEE_STATE: Record<FeeState, string> = { unknown: 'Not sure, ask', included: 'Included', extra: 'Costs extra', none: 'Does not apply' }
export const FEES = [['delivery', 'Delivery or travel'], ['setup', 'Setup'], ['teardown', 'Teardown and cleanup'], ['service', 'Service charge'], ['gratuity', 'Gratuity'], ['tax', 'Sales tax'], ['overtime', 'Overtime'], ['other', 'Other required fee']] as const
export type FeeId = (typeof FEES)[number][0]
export const FEE_LABEL = Object.fromEntries(FEES) as Record<FeeId, string>
const USUAL_FEES: Record<Pick, FeeId[]> = {
  venues: ['setup', 'teardown', 'service', 'tax', 'overtime'], caterers: ['delivery', 'setup', 'teardown', 'service', 'gratuity', 'tax'], photographers: ['delivery', 'overtime', 'tax'],
  djs: ['delivery', 'setup', 'overtime', 'gratuity'], florists: ['delivery', 'setup', 'teardown', 'tax'], cakes: ['delivery', 'setup', 'tax'], beauty: ['delivery', 'gratuity', 'tax'], officiants: ['delivery', 'gratuity'], rentals: ['delivery', 'setup', 'teardown', 'tax'],
}
export interface Fee { id: FeeId; state: FeeState; pct: boolean; /** Cents, or hundredths of a percent when pct. */ value: number | null }
export interface Payment { id: string; label: string; due: string; cents: number; paidOn: string }
export interface Option {
  id: string; cat: string; name: string; place: string; website: string; phone: string; pricePage: string; checkedOn: string
  basis: Basis; perGuest: boolean; priceCents: number | null; /** Top of a price range. A range counts as its middle. */ highCents: number | null; minimumCents: number | null
  includes: string; limits: string; terms: string; capacity: number | null; depositCents: number | null
  fees: Fee[]; status: Status; payments: Payment[]; notes: string
}
export interface Category { id: string; label: string; on: boolean; priority: Priority; allocCents: number | null }
export interface Scenario { id: string; name: string; guests: number; /** Category to option ID, or "drop". */ picks: Record<string, string> }
export interface TaskEdit { due?: string; done?: boolean; hidden?: boolean }
export interface Workspace {
  version: 1; town: string; state: string; date: string; guests: number; budgetCents: number | null; startedOn: string; reminders: boolean
  cats: Category[]; options: Option[]; scenarios: Scenario[]; tasks: { id: string; label: string; due: string; done: boolean }[]; edits: Record<string, TaskEdit>
  /** Free searches already copied in. */ imported: string[]
  /** The vendor we picked for each thing, so we can tell our picks from theirs. Null until the wedding is built. */ built: Record<string, string> | null
}

export const newId = () => Math.random().toString(36).slice(2, 11).padEnd(9, '0')
export const feesFor = (cat: string): Fee[] => (isPick(cat) ? USUAL_FEES[cat] : (['delivery', 'tax'] as FeeId[])).map((id) => ({ id, state: 'unknown', pct: id === 'service' || id === 'gratuity' || id === 'tax', value: null }))
export const blankOption = (cat: string): Option => ({ id: newId(), cat, name: '', place: '', website: '', phone: '', pricePage: '', checkedOn: '', basis: 'guess', perGuest: false, priceCents: null, highCents: null, minimumCents: null, includes: '', limits: '', terms: '', capacity: null, depositCents: null, fees: feesFor(cat), status: 'open', payments: [], notes: '' })
export function newWorkspace(o: { town?: string; state?: string; guests?: number; budgetCents?: number | null; date?: string; categories?: Pick[]; today: string }): Workspace {
  const on = o.categories ?? ['venues', 'caterers', 'photographers']
  return { version: 1, town: o.town ?? '', state: o.state ?? '', date: o.date ?? '', guests: o.guests ?? 100, budgetCents: o.budgetCents ?? null, startedOn: o.today, reminders: false,
    cats: PICKS.map(([id, label]) => ({ id, label, on: on.includes(id), priority: 'nice', allocCents: null })), options: [], scenarios: [], tasks: [], edits: {}, imported: [], built: null }
}

// ---- Bringing in the free budget ---------------------------------------------------------------
const site = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return '' } }
const fromVendor = (cat: Pick, v: Vendor, checkedOn: string): Option => ({ ...blankOption(cat), name: v.name, place: `${v.town}, ${v.state}`, website: v.website, phone: v.phone ?? '', pricePage: v.pricePage ?? '', checkedOn, basis: 'posted',
  perGuest: v.unit === 'per_guest' && v.low !== null, priceCents: v.low === null ? null : Math.round(v.low * 100), highCents: v.high === null || v.low === null || v.high === v.low ? null : Math.round(v.high * 100),
  includes: v.covers ?? '', notes: v.price ? `Their site says: ${v.price}` : '' })
/** Adds a finished search. Vendors already in the plan are left exactly as the couple has them. */
export function addResult(w: Workspace, r: BudgetResult, id: string): Workspace {
  if (w.imported.includes(id)) return w
  const fresh = r.rows.flatMap((row) => (row.vendors ?? []).filter((v) => !w.options.some((o) => o.cat === row.category && (o.name.toLowerCase() === v.name.toLowerCase() || (!!site(v.website) && site(o.website) === site(v.website))))).map((v) => fromVendor(row.category, v, r.checkedOn)))
  const n: Workspace = { ...w, budgetCents: w.budgetCents ?? r.budgetCents ?? null, date: w.date || r.date || '', imported: [...w.imported, id].slice(-40), options: [...w.options, ...fresh].slice(0, MAX.options),
    cats: w.cats.map((c) => (r.rows.some((x) => x.category === c.id) ? { ...c, on: true } : c)) }
  return w.cats.some((c) => c.allocCents !== null) ? n : withSuggested(n)
}

// ---- What things cost --------------------------------------------------------------------------
export interface Cost { base: number | null; fees: number; total: number | null; /** Fees still to ask about. */ unknown: string[]; atMinimum: boolean }
export function optionCost(o: Option, guests: number): Cost {
  const unknown = o.fees.filter((f) => f.state === 'unknown' || (f.state === 'extra' && f.value === null)).map((f) => FEE_LABEL[f.id])
  if (o.priceCents === null) return { base: null, fees: 0, total: null, unknown, atMinimum: false }
  const each = o.highCents !== null ? (o.priceCents + o.highCents) / 2 : o.priceCents, raw = Math.round(each * (o.perGuest ? guests : 1)), base = Math.max(raw, o.minimumCents ?? 0)
  const fees = o.fees.reduce((s, f) => s + (f.state !== 'extra' || f.value === null ? 0 : f.pct ? Math.round((base * f.value) / 10000) : f.value), 0)
  return { base, fees, total: base + fees, unknown, atMinimum: base > raw }
}
export interface Estimate { cents: number | null; from: 'booked' | 'chosen' | 'average' | 'none'; count: number; options: Option[] }
const inCat = (w: Workspace, cat: string) => w.options.filter((o) => o.cat === cat && o.status !== 'out')
const ten = (cents: number) => Math.round(cents / 1000) * 1000
/** The best number we have for a category: booked prices, else the top pick, else the average of priced vendors. */
export function estimateOf(w: Workspace, cat: string, guests = w.guests): Estimate {
  const all = inCat(w, cat), sum = (os: Option[]) => os.reduce((s, o) => s + (optionCost(o, guests).total ?? 0), 0), priced = all.filter((o) => o.priceCents !== null)
  for (const from of ['booked', 'chosen'] as const) { const os = priced.filter((o) => o.status === from); if (os.length) return { cents: sum(os), from, count: os.length, options: os } }
  return priced.length ? { cents: ten(sum(priced) / priced.length), from: 'average', count: priced.length, options: priced } : { cents: null, from: 'none', count: 0, options: [] }
}
export const active = (w: Workspace) => w.cats.filter((c) => c.on)
export const isBooked = (w: Workspace, cat: string) => w.options.some((o) => o.cat === cat && o.status === 'booked')
export const committedOf = (w: Workspace, cat: string) => w.options.filter((o) => o.cat === cat && o.status === 'booked').reduce((s, o) => s + (optionCost(o, w.guests).total ?? 0), 0)
/** Money already paid counts even if the vendor was later ruled out: it is still spent. */
export const paidOf = (w: Workspace, cat: string) => w.options.filter((o) => o.cat === cat).flatMap((o) => o.payments).reduce((s, p) => s + (p.paidOn ? p.cents : 0), 0)
export function totals(w: Workspace, guests = w.guests) {
  const cats = active(w), est = cats.map((c) => estimateOf(w, c.id, guests)), sum = (f: (c: Category) => number) => cats.reduce((s, c) => s + f(c), 0)
  const estimated = est.reduce((s, e) => s + (e.cents ?? 0), 0)
  return { planned: sum((c) => c.allocCents ?? 0), estimated, committed: sum((c) => committedOf(w, c.id)), paid: w.cats.reduce((s, c) => s + paidOf(w, c.id), 0),
    missing: cats.filter((_, i) => est[i].cents === null), priced: est.filter((e) => e.cents !== null).length, left: w.budgetCents === null ? null : w.budgetCents - estimated,
    unknownFees: cats.reduce((s, _, i) => s + (est[i].from === 'average' ? 0 : est[i].options.reduce((n, o) => n + optionCost(o, guests).unknown.length, 0)), 0) }
}

// ---- Sharing out the budget --------------------------------------------------------------------
/** Starts from what each thing costs locally. If that is over budget, flexible things are trimmed first, then nice-to-haves,
 *  never below the cheapest vendor price in the plan. Must-haves and booked vendors are left whole. No price means no amount. */
export function suggest(w: Workspace): { alloc: Record<string, number | null>; short: number } {
  const cats = active(w), alloc: Record<string, number | null> = Object.fromEntries(cats.map((c) => [c.id, estimateOf(w, c.id).cents]))
  let over = w.budgetCents === null ? 0 : cats.reduce((s, c) => s + (alloc[c.id] ?? 0), 0) - w.budgetCents
  for (const level of ['flexible', 'nice'] as const) {
    if (over <= 0) break
    const room = cats.filter((c) => c.priority === level && alloc[c.id] !== null && !isBooked(w, c.id)).map((c) => ({ id: c.id, room: Math.max(0, alloc[c.id]! - Math.min(...inCat(w, c.id).map((o) => optionCost(o, w.guests).total ?? Infinity))) }))
    const all = room.reduce((s, r) => s + r.room, 0), share = all ? Math.min(1, over / all) : 0
    for (const r of room) { const cut = share === 1 ? r.room : Math.min(r.room, Math.ceil((r.room * share) / 100) * 100); alloc[r.id]! -= cut; over -= cut }
  }
  return { alloc, short: Math.max(0, over) }
}
export const withSuggested = (w: Workspace): Workspace => { const { alloc } = suggest(w); return { ...w, cats: w.cats.map((c) => (c.on ? { ...c, allocCents: alloc[c.id] ?? null } : c)) } }

// ---- Ways to save ------------------------------------------------------------------------------
export interface Idea { cat: Category; option: Option; saves: number; total: number; tradeoffs: string[] }
/** The cheapest other vendor in each category that is not booked. Must-haves come last. */
export function ideas(w: Workspace): Idea[] {
  const order: Priority[] = ['flexible', 'nice', 'must']
  return active(w).flatMap((cat): Idea[] => {
    const now = estimateOf(w, cat.id); if (now.cents === null || now.from === 'booked') return []
    const best = inCat(w, cat.id).map((option) => ({ option, cost: optionCost(option, w.guests) })).filter((x) => x.cost.total !== null).sort((a, b) => a.cost.total! - b.cost.total!)[0]
    if (!best || best.cost.total! >= now.cents || best.option.status === 'chosen') return []
    const o = best.option, n = best.cost.unknown.length
    return [{ cat, option: o, total: best.cost.total!, saves: now.cents - best.cost.total!, tradeoffs: [
      ...(o.includes ? [`Includes: ${o.includes}`] : ['We do not know what this price includes.']), ...(o.limits ? [`Limits: ${o.limits}`] : []),
      ...(o.capacity !== null && o.capacity < w.guests ? [`Holds ${o.capacity}. You have ${w.guests} guests.`] : []), ...(n ? [`${n} ${n === 1 ? 'fee' : 'fees'} to ask about, so the real saving may be smaller.`] : []) ] }]
  }).sort((a, b) => order.indexOf(a.cat.priority) - order.indexOf(b.cat.priority) || b.saves - a.saves)
}
export function scenarioTotal(w: Workspace, s: Scenario): number {
  return active(w).reduce((sum, c) => {
    const p = s.picks[c.id]; if (isBooked(w, c.id) || !p) return sum + (estimateOf(w, c.id, s.guests).cents ?? 0)
    if (p === 'drop') return sum
    const o = w.options.find((x) => x.id === p && x.cat === c.id && x.status !== 'out')
    return sum + ((o && optionCost(o, s.guests).total) ?? estimateOf(w, c.id, s.guests).cents ?? 0)
  }, 0)
}
/** Swaps in cheaper vendors, flexible things first, until the plan fits. Must-haves are never touched. */
export function fit(w: Workspace, guests = w.guests): Scenario {
  const s: Scenario = { id: newId(), name: 'Fit my budget', guests, picks: {} }
  if (w.budgetCents !== null) for (const i of ideas({ ...w, guests })) { if (scenarioTotal(w, s) <= w.budgetCents) break; if (i.cat.priority !== 'must') s.picks[i.cat.id] = i.option.id }
  return s
}
export function applyScenario(w: Workspace, s: Scenario): Workspace {
  const p = (cat: string) => (isBooked(w, cat) ? undefined : s.picks[cat])
  return { ...w, guests: s.guests, cats: w.cats.map((c) => (p(c.id) === 'drop' ? { ...c, on: false } : c)),
    options: w.options.map((o) => { const x = p(o.cat); return !x || x === 'drop' ? o : o.id === x ? { ...o, status: 'chosen' as const } : o.status === 'chosen' ? { ...o, status: 'open' as const } : o }) }
}

// ---- Guest count -------------------------------------------------------------------------------
export function guestMath(w: Workspace, guests: number) {
  const now = totals(w).estimated, then = totals(w, guests).estimated, picks = active(w).flatMap((c) => { const e = estimateOf(w, c.id, guests); return e.from === 'average' ? [] : e.options })
  const rows = active(w).map((c) => ({ cat: c, now: estimateOf(w, c.id).cents, then: estimateOf(w, c.id, guests).cents })).filter((r) => r.now !== null)
  // Money that moves with the guest list. Averages move by the per-guest vendors inside them.
  const perGuest = active(w).reduce((s, c) => { const e = estimateOf(w, c.id, guests); return s + e.options.reduce((n, o) => { const k = optionCost(o, guests), more = optionCost(o, guests + 1); return n + (k.total === null ? 0 : (more.total! - k.total) / (e.from === 'average' ? e.count : 1)) }, 0) }, 0)
  return { now, then, delta: then - now, rows, eachExtra: Math.round(perGuest), moving: Math.min(then, Math.round(perGuest * guests)), fixed: Math.max(0, then - Math.round(perGuest * guests)),
    notes: picks.flatMap((o) => [
      ...(o.capacity !== null && guests > o.capacity ? [`${o.name || 'This vendor'} holds ${o.capacity}. That is ${guests - o.capacity} fewer than you need.`] : []),
      ...(optionCost(o, guests).atMinimum ? [`${o.name || 'This vendor'} has a minimum charge, so a smaller list does not cost less there.`] : []) ]) }
}

// ---- Payments ----------------------------------------------------------------------------------
export interface Bill extends Payment { option: Option; state: 'paid' | 'late' | 'soon' | 'later' | 'undated' }
const DAY = 864e5
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY)
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
export function bills(w: Workspace, today: string): Bill[] {
  const state = (p: Payment): Bill['state'] => (p.paidOn ? 'paid' : !p.due ? 'undated' : p.due < today ? 'late' : daysBetween(today, p.due) <= 14 ? 'soon' : 'later')
  return w.options.flatMap((option) => (option.status === 'out' ? option.payments.filter((p) => p.paidOn) : option.payments).map((p) => ({ ...p, option, state: state(p) }))).sort((a, b) => Number(!!a.paidOn) - Number(!!b.paidOn) || (a.due || '9').localeCompare(b.due || '9'))
}
/** What is left to pay a vendor, and how much of that has no payment line yet. */
export function balance(o: Option, guests: number) {
  const total = optionCost(o, guests).total, paid = o.payments.reduce((s, p) => s + (p.paidOn ? p.cents : 0), 0), listed = o.payments.reduce((s, p) => s + p.cents, 0)
  return { total, paid, owed: total === null ? null : total - paid, unlisted: total === null ? 0 : total - listed }
}
/** Marks a vendor booked and starts its payment list from the deposit the couple typed. Due dates are theirs to fill in. */
export function book(w: Workspace, id: string): Workspace {
  return { ...w, options: w.options.map((o) => {
    if (o.id !== id) return o
    const total = optionCost(o, w.guests).total, dep = o.depositCents
    const payments = o.payments.length || total === null ? o.payments : [...(dep ? [{ id: newId(), label: 'Deposit', due: '', cents: dep, paidOn: '' }] : []), ...(total > (dep ?? 0) ? [{ id: newId(), label: dep ? 'Balance' : 'Full price', due: '', cents: total - (dep ?? 0), paidOn: '' }] : [])]
    return { ...o, status: 'booked', payments }
  }) }
}

// ---- Timeline ----------------------------------------------------------------------------------
/** Months before the wedding. Common planning order, not a rule: every date can be changed. */
const LEAD: Record<Pick, number> = { venues: 12, photographers: 10, caterers: 9, djs: 8, florists: 7, officiants: 7, beauty: 6, cakes: 5, rentals: 5 }
const LAST: [string, string, number][] = [['invites', 'Send invitations', 2], ['count', 'Give vendors your final guest count', 0.75], ['confirm', 'Confirm arrival times with every vendor', 0.5]]
export interface Task { id: string; label: string; due: string; done: boolean; cat: string | null; own: boolean; late: boolean }
/** With less than 13 months to go, the same order is squeezed into the time there is. */
export function timeline(w: Workspace, today: string): Task[] {
  const span = w.date ? Math.max(0, daysBetween(w.startedOn, w.date)) : 0, scale = Math.min(1, span / (13 * 30.4))
  const at = (months: number) => (w.date ? addDays(w.date, -Math.round(months * 30.4 * scale)) : '')
  const made = [...active(w).map((c) => ({ id: `book-${c.id}`, label: `Book: ${c.label}`, months: isPick(c.id) ? LEAD[c.id] : 6, cat: c.id as string | null })), ...LAST.map(([id, label, months]) => ({ id, label, months, cat: null }))]
    .filter((t) => !w.edits[t.id]?.hidden).sort((a, b) => b.months - a.months).map((t) => ({ id: t.id, label: t.label, cat: t.cat, own: false, due: w.edits[t.id]?.due ?? at(t.months), done: (t.cat !== null && isBooked(w, t.cat)) || !!w.edits[t.id]?.done }))
  const all = [...made, ...w.tasks.map((t) => ({ ...t, cat: null, own: true }))].map((t) => ({ ...t, late: !t.done && !!t.due && t.due < today }))
  return all.map((t, i) => ({ t, i })).sort((a, b) => Number(a.t.done) - Number(b.t.done) || (a.t.due || '9').localeCompare(b.t.due || '9') || a.i - b.i).map((x) => x.t)
}
/** A calendar file: unpaid bills and open tasks that have dates. */
export function calendar(w: Workspace, today: string): string {
  const esc = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\s+/g, ' ').slice(0, 60), stamp = `${today.replace(/-/g, '')}T000000Z`
  const ev = (id: string, due: string, name: string) => ['BEGIN:VEVENT', `UID:${id}@howardweddingrentals.com`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${due.replace(/-/g, '')}`, `SUMMARY:${esc(name)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-P3D', `DESCRIPTION:${esc(name)}`, 'END:VALARM', 'END:VEVENT']
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Howard Wedding Rentals//Wedding Plan//EN', ...bills(w, today).filter((b) => !b.paidOn && b.due).flatMap((b) => ev(b.id, b.due, `Pay ${b.option.name}: ${b.label}`)), ...timeline(w, today).filter((t) => !t.done && t.due).flatMap((t) => ev(t.id, t.due, t.label)), 'END:VCALENDAR', ''].join('\r\n')
}

// ---- Messages ----------------------------------------------------------------------------------
export const MESSAGES = [['first', 'Ask if they are free'], ['quote', 'Ask for a full quote'], ['fees', 'Ask about missing fees'], ['flex', 'Ask what is flexible'], ['follow', 'Follow up'], ['no', 'Say no kindly']] as const
export type MessageId = (typeof MESSAGES)[number][0]
const ASK: Record<Pick, string> = {
  venues: 'Which tables, chairs, setup and cleanup are included? What is the rain plan, and how many guests can you hold?', caterers: 'Does the price per guest include staff, plates and drinks? Is there a food or drink minimum?', photographers: 'How many hours are included, and when would we get our photos?',
  djs: 'How many hours are included, and do you bring your own sound for the ceremony?', florists: 'Do you have a minimum order, and who picks up the rented pieces after?', cakes: 'What is your price per serving, and do you deliver and set up?', beauty: 'Is a trial included, and do you travel to us?', officiants: 'Do you help write the ceremony, and do you come to the rehearsal?', rentals: 'Are setup and pickup included, and what happens if something is damaged?',
}
const plain = (cents: number) => `$${Math.round(cents / 100).toLocaleString('en-US')}`
export const longDate = (d: string) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '')
export function message(kind: MessageId, w: Workspace, o: Option, shareBudget: boolean): { subject: string; body: string } {
  const cat = w.cats.find((c) => c.id === o.cat), what = (cat?.label ?? 'wedding').toLowerCase(), when = w.date ? `on ${longDate(w.date)}` : 'and are still choosing a date', where = w.town ? ` near ${w.town}` : ''
  const k = optionCost(o, w.guests), missing = k.unknown.map((f) => f.toLowerCase()), aim = shareBudget && cat?.allocCents ? ` We have about ${plain(cat.allocCents)} set aside for this.` : ''
  const price = o.priceCents === null ? '' : `${plain(o.priceCents)}${o.highCents ? ` to ${plain(o.highCents)}` : ''}${o.perGuest ? ' per guest' : ''}`
  // Over budget: ask everyone who is not booked for the same share of what is left.
  const t = totals(w), open = t.estimated - t.committed, tight = kind === 'first' && k.total !== null && w.budgetCents !== null && t.estimated > w.budgetCents && w.budgetCents > t.committed && open > 0 ? Math.round((k.total * (w.budgetCents - t.committed)) / open / 2500) * 2500 || null : null
  const hi = `Hi${o.name ? ` ${o.name}` : ''},`, bye = 'Thank you!'
  const text: Record<MessageId, [string, string[]]> = {
    first: [w.date ? `Are you free on ${longDate(w.date)}?` : 'Are you taking wedding bookings?', [`We are getting married${where} ${when}, with about ${w.guests} guests.${price ? ` We saw your price of ${price} on your website.` : ' We found you online and like your work.'}`, `${w.date ? 'Are you free that day?' : 'Which dates do you still have open?'}${isPick(o.cat) ? ` ${ASK[o.cat]}` : ''}`,
      tight !== null ? `Our whole budget is tight, and we hope to keep this to about ${plain(tight)}, with tax and fees. Is there a smaller package, a different day or something we could leave out that would get us close?` : k.total !== null ? `Our limit for this is about ${plain(k.total)}, with tax and fees. Could you send us your full price? If it comes to more, what could we change to stay under?` : 'Could you send us your full price, with tax and fees?']],
    quote: [`Wedding quote for ${w.guests} guests`, [`We are getting married${where} ${when}, with about ${w.guests} guests.${w.date ? ' Are you open that day?' : ''}`, `Could you send us a full quote?${isPick(o.cat) ? ` ${ASK[o.cat]}` : ''}`, `Please list each fee on its own line, including ${(missing.length ? missing : ['delivery', 'sales tax']).join(', ')}. We would also like to know the deposit, when the balance is due and your cancellation terms.${aim}`]],
    fees: ['A few questions about your price', [`${price ? `We have your price as ${price}.` : 'We are looking at your prices.'} Before we compare, could you tell us which of these are included and what the others cost?`, (missing.length ? missing : ['delivery', 'setup', 'sales tax']).map((f) => `- ${f[0].toUpperCase()}${f.slice(1)}`).join('\n'), `This is for about ${w.guests} guests${w.date ? ` ${when}` : ''}.`]],
    flex: ['Is there a package closer to our budget?', [`We like your work${price ? ` and have your price as ${price}` : ''}.${aim || ' It is a little more than we planned to spend.'}`, 'Is there a smaller package, a different day or something we could leave out that would bring the price down? If so, please tell us what would change.', 'If the price is firm, we understand.']],
    follow: ['Following up on our wedding', [`We wrote to you about our wedding${w.date ? ` ${when}` : ''} and wanted to check that you got it.`, `Are you still open, and could you send a quote for about ${w.guests} guests?`]],
    no: ['Thank you for your quote', [`Thank you for your time and your help with our ${what} plans. We have decided to go with someone else.`, 'We wish you a great season.']],
  }
  return { subject: text[kind][0], body: [hi, ...text[kind][1], ...(kind === 'no' ? [] : [bye])].join('\n\n') }
}

// ---- Anything that comes from outside is rebuilt field by field --------------------------------
export const MAX = { options: 150, payments: 24, cats: 24, tasks: 80, scenarios: 6 }
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const text = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').slice(0, n) : '')
const int = (v: unknown, max: number) => (Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as number) : null)
const cents = (v: unknown) => int(v, 1_000_000_000)
export const cleanDate = (v: unknown) => (typeof v === 'string' && /^20\d\d-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : '')
const url = (v: unknown) => { const s = text(v, 500); return /^https?:\/\/[^\s"<>]+$/i.test(s) ? s : '' }
const id = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : newId())
const one = <T extends string>(v: unknown, of: Record<T, unknown>, or: T): T => (typeof v === 'string' && Object.keys(of).includes(v) ? (v as T) : or)
const list = (v: unknown, n: number) => (Array.isArray(v) ? v.slice(0, n).map(obj) : [])
export function parseWorkspace(v: unknown): Workspace | null {
  const o = obj(v), guests = int(o.guests, 5000)
  if (o.version !== 1 || !guests || !Array.isArray(o.cats)) return null
  const seen = new Set<string>(), sent = list(o.cats, MAX.cats)
  const cat = (c: Record<string, unknown>, cid: string, label: string): Category => ({ id: cid, label, on: !!c.on, priority: one(c.priority, PRIORITY, 'nice'), allocCents: cents(c.allocCents) })
  const cats = [...PICKS.map(([pid]) => cat(obj(sent.find((c) => c.id === pid)), pid, PICK_LABEL[pid])), ...sent.filter((c) => typeof c.id === 'string' && /^own-[\w-]{1,30}$/.test(c.id) && !seen.has(c.id) && seen.add(c.id)).map((c) => cat(c, c.id as string, text(c.label, 40).trim() || 'Other'))]
  const ids = new Set(cats.map((c) => c.id)), used = new Set<string>(), unique = (x: unknown) => { let k = id(x); if (used.has(k)) k = newId(); used.add(k); return k }
  const options = list(o.options, MAX.options).filter((x) => typeof x.cat === 'string' && ids.has(x.cat)).map((x): Option => {
    const price = cents(x.priceCents), high = cents(x.highCents), got = list(x.fees, 20)
    return { id: unique(x.id), cat: x.cat as string, name: text(x.name, 90), place: text(x.place, 90), website: url(x.website), phone: text(x.phone, 30), pricePage: url(x.pricePage), checkedOn: cleanDate(x.checkedOn),
      basis: one(x.basis, BASIS, 'guess'), perGuest: !!x.perGuest, priceCents: price, highCents: price !== null && high !== null && high > price ? high : null, minimumCents: cents(x.minimumCents),
      includes: text(x.includes, 600), limits: text(x.limits, 600), terms: text(x.terms, 600), capacity: int(x.capacity, 100_000), depositCents: cents(x.depositCents),
      fees: FEES.flatMap(([fid]) => { const f = got.find((g) => g.id === fid); return f ? [{ id: fid, state: one(f.state, FEE_STATE, 'unknown'), pct: !!f.pct, value: f.pct ? int(f.value, 10_000) : cents(f.value) }] : [] }),
      status: one(x.status, STATUS, 'open'), notes: text(x.notes, 1000), payments: list(x.payments, MAX.payments).map((p) => ({ id: unique(p.id), label: text(p.label, 60), due: cleanDate(p.due), cents: cents(p.cents) ?? 0, paidOn: cleanDate(p.paidOn) })) }
  })
  return { version: 1, town: cleanTown(o.town) ?? '', state: STATES.includes(o.state as string) ? (o.state as string) : '', date: cleanDate(o.date), guests, budgetCents: cents(o.budgetCents), startedOn: cleanDate(o.startedOn) || new Date().toISOString().slice(0, 10), reminders: o.reminders === true, cats, options,
    scenarios: list(o.scenarios, MAX.scenarios).map((s) => ({ id: id(s.id), name: text(s.name, 60) || 'Plan', guests: int(s.guests, 5000) || guests, picks: Object.fromEntries(Object.entries(obj(s.picks)).filter(([k, p]) => ids.has(k) && typeof p === 'string' && /^[\w-]{1,40}$/.test(p))) as Record<string, string> })),
    tasks: list(o.tasks, MAX.tasks).map((t) => ({ id: unique(t.id), label: text(t.label, 120), due: cleanDate(t.due), done: !!t.done })),
    edits: Object.fromEntries(Object.entries(obj(o.edits)).filter(([k]) => /^[\w-]{1,50}$/.test(k)).slice(0, 60).map(([k, e]) => { const x = obj(e); return [k, { ...(typeof x.due === 'string' ? { due: cleanDate(x.due) } : {}), ...(x.done ? { done: true } : {}), ...(x.hidden ? { hidden: true } : {}) }] })),
    built: o.built && typeof o.built === 'object' ? Object.fromEntries(Object.entries(obj(o.built)).filter(([k, p]) => ids.has(k) && typeof p === 'string' && /^[\w-]{1,40}$/.test(p))) as Record<string, string> : null,
    imported: Array.isArray(o.imported) ? o.imported.filter((x): x is string => typeof x === 'string' && /^[\w-]{1,60}$/.test(x)).slice(-40) : [] }
}
/** Same number the free budget used, so a couple never sees two different totals. */
export const sameAsFree = (r: BudgetResult, cat: Pick) => { const c = (r.rows.find((x) => x.category === cat)?.vendors ?? []).map((v) => vendorCost(v, r.guests)).filter((n): n is number => n !== null); return c.length ? ten((c.reduce((a, b) => a + b, 0) / c.length) * 100) : null }
