// The screens of the paid budget and vendor planner. Each takes the plan and a setter, so the offer page can show the
// same screens with a made-up wedding. All math is in workspace.ts.
import { useId, useState, type ReactNode } from 'react'
import { usd } from './catalog'
import { download } from './client'
import { DateInput, NumberField } from './ui'
import {
  active, addDays, applyScenario, balance, BASIS, bills, blankOption, book, calendar, committedOf, daysBetween, estimateOf, FEE_LABEL, FEE_STATE, FEES, fit, guestMath, ideas, longDate, MAX, message, MESSAGES, newId, optionCost, paidOf, PRIORITY, scenarioTotal, STATUS, suggest, timeline, totals, withSuggested,
  type Basis, type Bill, type Category, type Fee, type FeeState, type MessageId, type Option, type Priority, type Scenario, type Status, type Workspace,
} from './workspace'

export interface PanelProps { w: Workspace; set: (w: Workspace) => void; today: string }
export const TABS = [['wedding', 'My wedding'], ['overview', 'Overview'], ['budget', 'Budget'], ['vendors', 'Vendors'], ['save', 'Ways to save'], ['guests', 'Guests'], ['payments', 'Payments'], ['timeline', 'Timeline'], ['messages', 'Messages']] as const
export type Tab = (typeof TABS)[number][0]

const money = (c: number | null) => (c === null ? '–' : usd(Math.round(c / 100) * 100).replace('$-', '-$'))
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const Cents = ({ label, value, onSet, hint }: { label: string; value: number | null; onSet: (c: number | null) => void; hint?: string }) => <NumberField label={label} money hint={hint} value={value === null ? null : value / 100} onChange={(n) => onSet(n === null ? null : Math.round(n * 100))} />
function Choice<T extends string>({ label, value, of, onSet, hide }: { label: string; value: T; of: Record<T, string>; onSet: (v: T) => void; hide?: boolean }) {
  const id = useId(); return <div><label htmlFor={id} className={hide ? 'sr' : undefined}>{label}</label><select id={id} value={value} onChange={(e) => onSet(e.target.value as T)}>{(Object.entries(of) as [T, string][]).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
}
function Words({ label, value, onSet, long, hint, max = 600 }: { label: string; value: string; onSet: (v: string) => void; long?: boolean; hint?: string; max?: number }) {
  const id = useId(); return <div><label htmlFor={id}>{label}</label>{long ? <textarea id={id} rows={3} maxLength={max} value={value} onChange={(e) => onSet(e.target.value)} /> : <input id={id} maxLength={max} value={value} onChange={(e) => onSet(e.target.value)} />}{hint && <span className="hint">{hint}</span>}</div>
}
const Dated = ({ label, value, onSet }: { label: string; value: string; onSet: (v: string) => void }) => { const id = useId(); return <div><label htmlFor={id}>{label}</label><DateInput id={id} value={value} onSet={onSet} /></div> }
const edit = (w: Workspace, id: string, p: Partial<Option>): Workspace => ({ ...w, options: w.options.map((o) => (o.id === id ? { ...o, ...p } : o)) })
const editCat = (w: Workspace, id: string, p: Partial<Category>): Workspace => ({ ...w, cats: w.cats.map((c) => (c.id === id ? { ...c, ...p } : c)) })
const setStatus = (w: Workspace, o: Option, s: Status): Workspace => {
  if (s === 'booked') return book(w, o.id)
  const n = edit(w, o.id, { status: s }) // only one top pick per category
  return s === 'chosen' ? { ...n, options: n.options.map((x) => (x.cat === o.cat && x.id !== o.id && x.status === 'chosen' ? { ...x, status: 'open' } : x)) } : n
}
const FROM = { booked: 'Booked', chosen: 'Your top pick', none: 'No price yet' }
const source = (w: Workspace, id: string) => { const e = estimateOf(w, id); return e.from === 'average' ? (e.count === 1 ? 'From the only price so far' : `Average of ${e.count} prices`) : FROM[e.from] }

// ---- Overview ----------------------------------------------------------------------------------
export function Totals({ w }: { w: Workspace }) {
  const t = totals(w), over = t.left !== null && t.left < 0
  return <div className="figures">
    <div className={`figure main${over ? ' over' : ''}`}><span>{t.left === null ? 'Estimated so far' : over ? 'Over your budget by about' : 'Left in your budget'}</span><strong>{money(t.left === null ? t.estimated : Math.abs(t.left))}</strong><small>{t.left === null ? 'Add your budget to see where you stand.' : `${money(t.estimated)} estimated against ${money(w.budgetCents)}`}</small></div>
    {([['Planned', t.planned, 'What you set aside'], ['Estimated', t.estimated, 'Best prices so far'], ['Committed', t.committed, 'Vendors you booked'], ['Paid', t.paid, 'Already gone out']] as const).map(([n, v, h]) => <div key={n} className="figure"><span>{n}</span><strong>{money(v)}</strong><small>{h}</small></div>)}
  </div>
}
export function Overview({ w, today, go }: PanelProps & { go: (t: Tab) => void }) {
  const t = totals(w), due = bills(w, today).filter((b) => b.state === 'late' || b.state === 'soon'), late = timeline(w, today).filter((x) => x.late), next = timeline(w, today).filter((x) => !x.done && !x.late)
  const g = guestMath(w, w.guests).notes
  const now: [Tab, string][] = [
    ...due.slice(0, 3).map((b): [Tab, string] => ['payments', `${b.state === 'late' ? 'Overdue' : 'Due soon'}: ${money(b.cents)} to ${b.option.name || 'a vendor'} on ${longDate(b.due)}`]),
    ...(t.left !== null && t.left < 0 ? [['save', `You are about ${money(-t.left)} over. See ways to bring it down.`] as [Tab, string]] : []),
    ...g.slice(0, 2).map((n): [Tab, string] => ['guests', n]),
    ...late.slice(0, 2).map((x): [Tab, string] => ['timeline', `Past its date: ${x.label}`]),
    ...(t.unknownFees ? [['vendors', `${count(t.unknownFees, 'fee')} to ask your top picks and booked vendors about.`] as [Tab, string]] : []),
    ...(t.missing.length ? [['messages', `No price yet for ${t.missing.map((c) => c.label.toLowerCase()).join(', ')}. Send a quote request.`] as [Tab, string]] : []),
    ...(w.budgetCents === null ? [['budget', 'Add your total budget.'] as [Tab, string]] : []), ...(!w.date ? [['budget', 'Add your wedding date to get a booking timeline.'] as [Tab, string]] : []),
  ]
  return <><Totals w={w} />
    {t.missing.length > 0 && <p className="hint">The estimate covers {t.priced} of {active(w).length} things on your list. The rest have no price yet, so the full cost will be higher.</p>}
    <div className="tunes"><div className="card"><h2>What needs you now</h2>{now.length ? <ul className="plain">{now.map(([tab, s]) => <li key={s}><button className="link" onClick={() => go(tab)}>{s}</button></li>)}</ul> : <p>Nothing is overdue. You are on track.</p>}</div>
      <div className="card"><h2>Coming up</h2><ul className="plain">{next.slice(0, 4).map((x) => <li key={x.id}><strong>{x.label}</strong><br /><span className="hint">{x.due ? longDate(x.due) : 'Add your wedding date to see when'}</span></li>)}</ul><button className="link" onClick={() => go('timeline')}>See the whole timeline</button></div></div></>
}

// ---- Budget ------------------------------------------------------------------------------------
export function Budget({ w, set }: PanelProps) {
  const [own, setOwn] = useState(''), s = suggest(w), off = w.cats.filter((c) => !c.on), t = totals(w)
  const spare = w.budgetCents === null ? null : w.budgetCents - t.planned
  return <><Totals w={w} />
    <div className="card"><h2>The basics</h2><div className="grid4"><Cents label="Total budget" value={w.budgetCents} onSet={(budgetCents) => set({ ...w, budgetCents })} /><NumberField label="Guests" value={w.guests} max={5000} onChange={(n) => n && set({ ...w, guests: n })} /><Dated label="Wedding date" value={w.date} onSet={(date) => set({ ...w, date })} /><Words label="Town" max={50} value={w.town} onSet={(town) => set({ ...w, town })} /></div></div>
    <div className="card"><h2>Where the money goes</h2><p>Mark what matters most, then let us suggest amounts. We start from local prices and trim flexible things first. Change any number.</p>
      <div className="row"><button className="btn" onClick={() => set(withSuggested(w))}>Suggest amounts for me</button>{spare !== null && <span className="hint" role="status">{spare >= 0 ? `${money(spare)} not set aside yet` : `You have set aside ${money(-spare)} more than your budget`}</span>}</div>
      {s.short > 0 && <p className="note" style={{ marginTop: 14 }}>Even with the cheapest prices we have for anything flexible, you would be about {money(s.short)} over. A shorter guest list or leaving something out would close the gap.</p>}
      <div className="cats">{active(w).map((c) => { const e = estimateOf(w, c.id), gap = c.allocCents !== null && e.cents !== null ? e.cents - c.allocCents : 0; return <div key={c.id} className="cat"><h3>{c.label}</h3>
        <Choice hide label={`How important is ${c.label.toLowerCase()}?`} value={c.priority} of={PRIORITY} onSet={(priority: Priority) => set(editCat(w, c.id, { priority }))} />
        <Cents label="Planned" value={c.allocCents} onSet={(allocCents) => set(editCat(w, c.id, { allocCents }))} />
        <dl><div><dt>Estimated</dt><dd>{money(e.cents)}</dd></div><div><dt>Committed</dt><dd>{money(committedOf(w, c.id))}</dd></div><div><dt>Paid</dt><dd>{money(paidOf(w, c.id))}</dd></div></dl>
        <p className="hint">{source(w, c.id)}{gap > 0 ? `. ${money(gap)} more than planned` : ''}</p><button className="link" onClick={() => set(editCat(w, c.id, { on: false }))}>Take off my list<span className="sr">: {c.label}</span></button></div> })}</div>
      <h3>Add something</h3><div className="chips">{off.map((c) => <button key={c.id} className="chip" onClick={() => set(editCat(w, c.id, { on: true }))}>+ {c.label}</button>)}</div>
      <form className="row" style={{ marginTop: 14 }} onSubmit={(e) => { e.preventDefault(); const label = own.trim(); if (!label || w.cats.length >= MAX.cats) return; set({ ...w, cats: [...w.cats, { id: `own-${newId()}`, label: label.slice(0, 40), on: true, priority: 'nice', allocCents: null }] }); setOwn('') }}><div style={{ flex: '1 1 220px' }}><Words label="Something else" max={40} value={own} onSet={setOwn} /></div><button className="btn alt" style={{ alignSelf: 'end' }}>Add it</button></form></div></>
}

// ---- Vendors -----------------------------------------------------------------------------------
const phoneText = (p: string) => (/^\d{10}$/.test(p) ? `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}` : p)
const priceText = (o: Option) => (o.priceCents === null ? 'No price yet' : `${usd(o.priceCents)}${o.highCents ? ` to ${usd(o.highCents)}` : ''}${o.perGuest ? ' per guest' : ''}`)
const feeText = (f: Fee) => (f.state === 'extra' && f.value !== null ? (f.pct ? `${f.value / 100}%` : usd(f.value)) : f.state === 'extra' ? 'Extra, amount not known' : FEE_STATE[f.state])
export function Compare({ w, cat }: { w: Workspace; cat: string }) {
  const os = w.options.filter((o) => o.cat === cat && o.status !== 'out'), cost = os.map((o) => optionCost(o, w.guests)), low = Math.min(...cost.map((k) => k.total ?? Infinity))
  if (!os.length) return null
  const fees = FEES.filter(([id]) => os.some((o) => o.fees.some((f) => f.id === id)))
  const row = (label: string, cell: (o: Option, i: number) => ReactNode, cls = '') => <tr key={label} className={cls}><th scope="row">{label}</th>{os.map((o, i) => <td key={o.id}>{cell(o, i)}</td>)}</tr>
  return <div className="scroll" tabIndex={0} role="group" aria-label="Vendors side by side. Scroll sideways to see them all."><table className="versus"><thead><tr><th scope="col"><span className="sr">What we compare</span></th>{os.map((o) => <th key={o.id} scope="col">{o.name || 'No name yet'}<small>{STATUS[o.status]}</small></th>)}</tr></thead><tbody>
    {row(`Cost for ${w.guests} guests`, (_, i) => <><strong>{cost[i].total === null ? 'Ask for a price' : usd(cost[i].total!)}</strong>{cost[i].total === low && os.length > 1 && <small className="best">Lowest so far</small>}{cost[i].total !== null && cost[i].unknown.length > 0 && <small>Plus {count(cost[i].unknown.length, 'unknown fee')}</small>}</>, 'full')}
    {row('Price', (o, i) => <>{priceText(o)}{cost[i].atMinimum && <small>Raised to their minimum</small>}</>)}{row('How sure is it?', (o) => <>{o.priceCents === null ? '–' : BASIS[o.basis]}{o.basis === 'posted' && o.priceCents !== null && o.checkedOn && <small>Checked {longDate(o.checkedOn)}</small>}</>)}
    {row('Minimum charge', (o) => (o.minimumCents === null ? 'Not known' : usd(o.minimumCents)))}{fees.map(([id, label]) => row(label, (o) => { const f = o.fees.find((x) => x.id === id); return f ? feeText(f) : '–' }))}
    {row('Includes', (o) => o.includes || '–')}{row('Limits', (o) => o.limits || '–')}{row('Deposit', (o) => (o.depositCents === null ? 'Not known' : usd(o.depositCents)))}{row('Terms', (o) => o.terms || '–')}
    {os.some((o) => o.capacity !== null) && row('Holds', (o) => (o.capacity === null ? 'Not known' : <>{o.capacity}{o.capacity < w.guests && <small className="warn">Too small for {w.guests}</small>}</>))}
  </tbody></table></div>
}
function FeeRows({ o, on }: { o: Option; on: (fees: Fee[]) => void }) {
  const put = (id: Fee['id'], p: Partial<Fee>) => on(o.fees.map((f) => (f.id === id ? { ...f, ...p } : f))), more = FEES.filter(([id]) => !o.fees.some((f) => f.id === id))
  return <fieldset><legend>Fees people miss</legend><p className="hint">Leave a fee on “Not sure” until the vendor answers. We never guess it for you.</p>{o.fees.map((f) => <div key={f.id} className="fee"><strong>{FEE_LABEL[f.id]}</strong><Choice hide label={`${FEE_LABEL[f.id]}: is it included?`} value={f.state} of={FEE_STATE} onSet={(state: FeeState) => put(f.id, { state })} />
    {f.state === 'extra' && <><NumberField label={f.pct ? 'Percent' : 'Dollars'} money={!f.pct} max={f.pct ? 100 : undefined} value={f.value === null ? null : f.value / 100} onChange={(n) => put(f.id, { value: n === null ? null : Math.round(n * 100) })} /><Choice label="Charged as" value={f.pct ? 'pct' : 'flat'} of={{ flat: 'Dollar amount', pct: 'Percent of price' }} onSet={(v) => put(f.id, { pct: v === 'pct', value: null })} /></>}</div>)}
    {more.length > 0 && <div className="chips">{more.map(([id, l]) => <button type="button" key={id} className="chip" onClick={() => on([...o.fees, { id, state: 'unknown', pct: false, value: null }])}>+ {l}</button>)}</div>}</fieldset>
}
function VendorCard({ w, set, o, open, toggle }: { w: Workspace; set: PanelProps['set']; o: Option; open: boolean; toggle: () => void }) {
  const k = optionCost(o, w.guests), put = (p: Partial<Option>) => set(edit(w, o.id, p))
  return <article className={`card vendor ${o.status}`} aria-label={o.name || 'New vendor'}><div className="vhead"><div><h3>{o.name || 'New vendor'}</h3><p className="hint">{[o.place, o.priceCents === null ? '' : BASIS[o.basis]].filter(Boolean).join(' · ')}</p></div><div className="vcost"><strong>{k.total === null ? 'No price yet' : usd(k.total)}</strong>{k.total !== null && k.unknown.length > 0 && <span className="hint">plus {count(k.unknown.length, 'unknown fee')}</span>}</div></div>
    <p className="links">{o.phone && <a href={`tel:${o.phone.replace(/[^\d+]/g, '')}`}>{phoneText(o.phone)}</a>}{o.website && <a href={o.website} target="_blank" rel="noopener noreferrer nofollow">Website</a>}{o.pricePage && <a href={o.pricePage} target="_blank" rel="noopener noreferrer nofollow">Where we saw the price</a>}</p>
    <div className="row"><div style={{ minWidth: 170 }}><Choice hide label={`Status of ${o.name || 'this vendor'}`} value={o.status} of={STATUS} onSet={(s) => set(setStatus(w, o, s))} /></div><button className="btn alt" aria-expanded={open} onClick={toggle}>{open ? 'Done' : 'Edit details'}</button></div>
    {open && <div className="vedit"><div className="grid2"><Words label="Vendor name" max={90} value={o.name} onSet={(name) => put({ name })} /><Choice label="Where the price is from" value={o.basis} of={BASIS} onSet={(basis: Basis) => put({ basis })} />
      <Cents label="Price" value={o.priceCents} onSet={(priceCents) => put({ priceCents, highCents: null, ...(o.basis === 'posted' ? { basis: 'guess' as const, checkedOn: '' } : {}) })} hint={o.highCents ? `They post a range up to ${usd(o.highCents)}. We count the middle.` : undefined} /><Choice label="That price is" value={o.perGuest ? 'each' : 'all'} of={{ all: 'For everything', each: 'Per guest' }} onSet={(v) => put({ perGuest: v === 'each' })} />
      <Cents label="Minimum charge, if any" value={o.minimumCents} onSet={(minimumCents) => put({ minimumCents })} /><Cents label="Deposit to book" value={o.depositCents} onSet={(depositCents) => put({ depositCents })} /></div>
      <FeeRows o={o} on={(fees) => put({ fees })} />
      <div className="grid2"><Words long label="What is included" value={o.includes} onSet={(includes) => put({ includes })} /><Words long label="Limits and rules" value={o.limits} onSet={(limits) => put({ limits })} /><Words long label="Payment and cancellation terms" value={o.terms} onSet={(terms) => put({ terms })} /><Words long label="Your notes" max={1000} value={o.notes} onSet={(notes) => put({ notes })} />
        <NumberField label="Most guests they can take" value={o.capacity} max={100000} onChange={(capacity) => put({ capacity })} /><Words label="Phone" max={30} value={o.phone} onSet={(phone) => put({ phone })} /></div><Words label="Website" max={500} value={o.website} onSet={(website) => put({ website })} hint="Start with https://" />
      <button className="link" onClick={() => { if (window.confirm(`Delete ${o.name || 'this vendor'} and its payments from your plan?`)) set({ ...w, options: w.options.filter((x) => x.id !== o.id) }) }}>Delete this vendor</button></div>}</article>
}
const NEAR = ['KY', 'IN', 'TN', 'IL']
export function Vendors({ w, set }: PanelProps) {
  const cats = active(w), [pick, setPick] = useState(cats[0]?.id ?? ''), [open, setOpen] = useState<string | null>(null), cat = cats.find((c) => c.id === pick) ?? cats[0]
  if (!cat) return <div className="card"><h2>Your list is empty</h2><p>Add something on the Budget tab first.</p></div>
  const mine = w.options.filter((o) => o.cat === cat.id), rank = (s: Status) => ['booked', 'chosen', 'open', 'out'].indexOf(s)
  const add = () => { const o = blankOption(cat.id); set({ ...w, options: [...w.options, o] }); setOpen(o.id) }
  return <><div className="chips" role="group" aria-label="Pick a category">{cats.map((c) => <button key={c.id} className="chip" aria-pressed={c.id === cat.id} onClick={() => setPick(c.id)}>{c.label}</button>)}</div>
    <div className="card"><h2>{cat.label}, side by side</h2><Compare w={w} cat={cat.id} />{mine.length === 0 && <p>No vendors here yet. Add one you are talking to.</p>}<p className="hint" style={{ marginTop: 12 }}>A price posted online is not a quote. Ask for one in writing, then change the price to “Vendor quote.”</p></div>
    {[...mine].sort((a, b) => rank(a.status) - rank(b.status)).map((o) => <VendorCard key={o.id} w={w} set={set} o={o} open={open === o.id} toggle={() => setOpen(open === o.id ? null : o.id)} />)}
    <button className="btn" disabled={w.options.length >= MAX.options} onClick={add}>Add a vendor</button>
    {cat.id === 'rentals' && NEAR.includes(w.state) && <div className="card quiet"><h3>Getting married within 120 miles of Owensboro, KY?</h3><p>We rent wooden church pews for outdoor ceremonies, and our own crew delivers and places them.</p><a href="/contact" target="_blank" rel="noopener">Ask us for a quote</a></div>}</>
}

// ---- Ways to save ------------------------------------------------------------------------------
export function Save({ w, set, demo }: PanelProps & { demo?: boolean }) {
  const [s, setS] = useState<Scenario>({ id: 'try', name: '', guests: w.guests, picks: {} }), base = totals(w).estimated, now = scenarioTotal(w, s), list = ideas({ ...w, guests: s.guests }), saved = base - now, left = w.budgetCents === null ? null : w.budgetCents - now
  const pick = (cat: string, v: string) => { const picks = { ...s.picks }; if (v) picks[cat] = v; else delete picks[cat]; setS({ ...s, picks }) }
  const changed = s.guests !== w.guests || Object.keys(s.picks).length > 0
  return <><div className="card"><h2>Try a different plan</h2><p>Nothing changes in your real plan until you say so.</p>
      <div className="figures three" aria-live="polite"><div className="figure"><span>Your plan now</span><strong>{money(base)}</strong></div><div className="figure"><span>This version</span><strong>{money(now)}</strong><small>{saved > 0 ? `About ${money(saved)} less` : saved < 0 ? `About ${money(-saved)} more` : 'No change yet'}</small></div><div className={`figure${left !== null && left < 0 ? ' over' : ''}`}><span>{left === null ? 'Budget' : left < 0 ? 'Still over by' : 'Left in your budget'}</span><strong>{left === null ? '–' : money(Math.abs(left))}</strong></div></div>
      <div className="row"><button className="btn" disabled={w.budgetCents === null} onClick={() => setS({ ...fit(w, s.guests), id: 'try', name: '' })}>Find a version that fits</button>{changed && <button className="link" onClick={() => setS({ id: 'try', name: '', guests: w.guests, picks: {} })}>Start over</button>}</div>
      {w.budgetCents === null && <p className="hint">Add your total budget first.</p>}<p className="hint" style={{ marginTop: 10 }}>We swap in cheaper vendors for flexible things first, then nice-to-haves. We never touch a must-have.</p>
      <div className="cats slim"><div className="cat"><h3>Guests</h3><NumberField label="Guest count to try" value={s.guests} max={5000} onChange={(n) => n && setS({ ...s, guests: n })} /></div>{active(w).map((c) => { const e = estimateOf(w, c.id), opts = w.options.filter((o) => o.cat === c.id && o.status !== 'out' && o.priceCents !== null); return <div key={c.id} className="cat"><h3>{c.label}</h3>{e.from === 'booked' ? <p className="hint">Booked, so it stays as it is.</p> : <Choice hide label={`${c.label} in this version`} value={s.picks[c.id] ?? ''} of={{ '': `Keep as is, ${money(e.cents)}`, ...Object.fromEntries(opts.map((o) => [o.id, `${o.name || 'No name yet'}, ${money(optionCost(o, s.guests).total)}`])), drop: 'Leave it out' } as Record<string, string>} onSet={(v) => pick(c.id, v)} />}</div> })}</div>
      {!demo && changed && <div className="row" style={{ marginTop: 18 }}><button className="btn" onClick={() => { if (window.confirm('Use this version? It changes your guest count, top picks and list.')) { const n = applyScenario(w, s); set(n); setS({ id: 'try', name: '', guests: n.guests, picks: {} }) } }}>Use this version</button><button className="btn alt" disabled={w.scenarios.length >= MAX.scenarios} onClick={() => set({ ...w, scenarios: [...w.scenarios, { ...s, id: newId(), name: `${s.guests} guests, ${money(now)}` }] })}>Save it to compare</button></div>}</div>
    {w.scenarios.length > 0 && <div className="card"><h2>Saved versions</h2><ul className="plain">{w.scenarios.map((x) => <li key={x.id} className="row between"><span><strong>{money(scenarioTotal(w, x))}</strong><br /><span className="hint">{x.guests} guests, {count(Object.keys(x.picks).length, 'change')}</span></span><span className="row"><button className="link" onClick={() => setS({ ...x, id: 'try' })}>Open</button><button className="link" onClick={() => set({ ...w, scenarios: w.scenarios.filter((y) => y.id !== x.id) })}>Delete</button></span></li>)}</ul></div>}
    <div className="card"><h2>What each swap means</h2>{list.length ? list.map((i) => <div key={i.cat.id} className="idea"><div className="row between"><h3>{i.cat.label}: {i.option.name || 'No name yet'}</h3><strong>About {money(i.saves)} less</strong></div><p className="hint">{PRIORITY[i.cat.priority]} · {money(i.total)} for {s.guests} guests · {BASIS[i.option.basis]}</p><ul>{i.tradeoffs.map((t) => <li key={t}>{t}</li>)}</ul><button className="link" onClick={() => pick(i.cat.id, i.option.id)}>{s.picks[i.cat.id] === i.option.id ? 'In this version' : 'Try it in this version'}</button></div>) : <p>There is no cheaper priced vendor in your plan yet. Add more vendors or quotes, or try a smaller guest list.</p>}</div></>
}

// ---- Guests ------------------------------------------------------------------------------------
export function Guests({ w, set, demo }: PanelProps & { demo?: boolean }) {
  const [n, setN] = useState(w.guests), id = useId(), m = guestMath(w, n), top = Math.max(200, Math.ceil((w.guests * 2) / 50) * 50)
  return <div className="card"><h2>What if the guest list changes?</h2><label htmlFor={id}>Guests: <strong>{n}</strong></label><input id={id} type="range" min={10} max={top} step={5} value={n} onChange={(e) => setN(Number(e.target.value))} />
    <div className="figures three" aria-live="polite"><div className="figure main"><span>{n} guests</span><strong>{money(m.then)}</strong><small>{m.delta === 0 ? 'Same as your plan now' : `${money(Math.abs(m.delta))} ${m.delta > 0 ? 'more' : 'less'} than ${w.guests} guests`}</small></div><div className="figure"><span>Each extra guest</span><strong>{money(m.eachExtra)}</strong><small>Based on per-guest prices</small></div><div className="figure"><span>Stays the same</span><strong>{money(m.fixed)}</strong><small>Set prices and minimums</small></div></div>
    {m.notes.map((x) => <p key={x} className="note">{x}</p>)}
    <table className="ledger"><tbody>{m.rows.map((r) => <tr key={r.cat.id}><th scope="row">{r.cat.label}</th><td>{money(r.then)}{r.then !== r.now && <span className="hint"> was {money(r.now)}</span>}</td></tr>)}</tbody></table>
    {!demo && n !== w.guests && <button className="btn" style={{ marginTop: 18 }} onClick={() => set({ ...w, guests: n })}>Plan for {n} guests</button>}</div>
}

// ---- Payments ----------------------------------------------------------------------------------
const STATE: Record<Bill['state'], string> = { paid: 'Paid', late: 'Overdue', soon: 'Due soon', later: 'Coming up', undated: 'Needs a date' }
export function Payments({ w, set, today }: PanelProps) {
  const all = bills(w, today), hired = w.options.filter((o) => o.status === 'booked' || o.payments.length), [who, setWho] = useState(''), open = all.filter((b) => !b.paidOn), sum = (s: Bill[]) => s.reduce((n, b) => n + b.cents, 0)
  const put = (b: Bill, p: Partial<Bill>) => set(edit(w, b.option.id, { payments: b.option.payments.map((x) => (x.id === b.id ? { id: x.id, label: p.label ?? x.label, due: p.due ?? x.due, cents: p.cents ?? x.cents, paidOn: p.paidOn ?? x.paidOn } : x)) }))
  const add = (o: Option) => { const left = balance(o, w.guests).unlisted; set(edit(w, o.id, { payments: [...o.payments, { id: newId(), label: 'Payment', due: '', cents: Math.max(0, left), paidOn: '' }] })) }
  const next30 = open.filter((b) => b.due && b.due <= addDays(today, 30))
  return <><div className="figures three"><div className="figure main"><span>Due in the next 30 days</span><strong>{money(sum(next30))}</strong><small>{count(next30.length, 'payment')}, overdue ones included</small></div><div className="figure"><span>Paid so far</span><strong>{money(totals(w).paid)}</strong></div><div className="figure"><span>Still to pay</span><strong>{money(hired.filter((o) => o.status === 'booked').reduce((s, o) => s + Math.max(0, balance(o, w.guests).owed ?? 0), 0))}</strong><small>To vendors you booked</small></div></div>
    <div className="card"><h2>Deposits and payments</h2>{all.length === 0 && <p>Mark a vendor “Booked” on the Vendors tab. Its deposit and balance show up here, ready for due dates.</p>}
      {all.map((b) => <div key={b.id} className={`bill ${b.state}`}><div className="row between"><h3>{b.option.name || 'Vendor'}</h3><span className="tagged">{STATE[b.state]}</span></div><div className="grid4"><Words label="What for" max={60} value={b.label} onSet={(label) => put(b, { label })} /><Cents label="Amount" value={b.cents} onSet={(c) => put(b, { cents: c ?? 0 })} /><Dated label="Due" value={b.due} onSet={(due) => put(b, { due })} /><Dated label="Paid on" value={b.paidOn} onSet={(paidOn) => put(b, { paidOn })} /></div>
        <div className="row">{!b.paidOn && <button className="btn alt" onClick={() => put(b, { paidOn: today })}>Mark paid today</button>}<button className="link" onClick={() => { if (window.confirm(`Delete “${b.label}” for ${b.option.name || 'this vendor'}?`)) set(edit(w, b.option.id, { payments: b.option.payments.filter((x) => x.id !== b.id) })) }}>Delete</button></div></div>)}
      {hired.map((o) => { const x = balance(o, w.guests).unlisted; return x !== 0 && o.status === 'booked' ? <p key={o.id} className="note">{x > 0 ? `${money(x)} of ${o.name || 'this vendor'}’s cost has no payment listed yet.` : `The payments for ${o.name || 'this vendor'} add up to ${money(-x)} more than its cost.`}</p> : null })}
      {hired.length > 0 && <form className="row" onSubmit={(e) => { e.preventDefault(); const o = hired.find((x) => x.id === who) ?? hired[0]; if (o.payments.length < MAX.payments) add(o) }}><div style={{ flex: '1 1 220px' }}><Choice label="Add a payment for" value={hired.some((x) => x.id === who) ? who : hired[0].id} of={Object.fromEntries(hired.map((o) => [o.id, o.name || 'No name yet']))} onSet={setWho} /></div><button className="btn" style={{ alignSelf: 'end' }}>Add a payment</button></form>}</div>
    <div className="card"><h2>Reminders</h2><label className="tick"><input type="checkbox" checked={w.reminders} onChange={(e) => set({ ...w, reminders: e.target.checked })} />Email me about a week before each payment is due.</label><p className="hint">We send them to the address you used at checkout.</p><Ics w={w} today={today} /></div></>
}
const Ics = ({ w, today }: { w: Workspace; today: string }) => <button className="btn alt" onClick={() => download('Wedding-Dates.ics', calendar(w, today), 'text/calendar')}>Add my dates to a calendar</button>

// ---- Timeline ----------------------------------------------------------------------------------
export function Timeline({ w, set, today }: PanelProps) {
  const [name, setName] = useState(''), list = timeline(w, today), left = w.date ? daysBetween(today, w.date) : null
  const put = (id: string, own: boolean, p: { due?: string; done?: boolean }) => set(own ? { ...w, tasks: w.tasks.map((t) => (t.id === id ? { ...t, ...p } : t)) } : { ...w, edits: { ...w.edits, [id]: { ...w.edits[id], ...p } } })
  return <div className="card"><h2>{left === null ? 'Your booking timeline' : left > 0 ? `${left} days to go` : left === 0 ? 'Today is the day' : 'Congratulations'}</h2>{!w.date ? <div style={{ maxWidth: 260, marginBottom: 18 }}><Dated label="Add your wedding date" value="" onSet={(date) => set({ ...w, date })} /></div> : <p>We spread these over the time you have, in the order most couples book. Change any date.</p>}
    {list.map((t) => { const c = t.cat && w.cats.find((x) => x.id === t.cat), must = c && c.priority === 'must' && !t.done; return <div key={t.id} className={`task${t.done ? ' done' : ''}${t.late ? ' late' : ''}`}><label className="tick"><input type="checkbox" checked={t.done} disabled={!!t.cat && w.options.some((o) => o.cat === t.cat && o.status === 'booked')} onChange={(e) => put(t.id, t.own, { done: e.target.checked })} /><span>{t.label}{must && <span className="hint">, must have</span>}{t.late && <strong className="warn"> Past its date</strong>}</span></label><div className="when"><label className="sr" htmlFor={`d-${t.id}`}>Date for {t.label}</label><DateInput id={`d-${t.id}`} value={t.due} onSet={(due) => put(t.id, t.own, { due })} /><button className="link" onClick={() => set(t.own ? { ...w, tasks: w.tasks.filter((x) => x.id !== t.id) } : { ...w, edits: { ...w.edits, [t.id]: { ...w.edits[t.id], hidden: true } } })}>Remove<span className="sr"> {t.label}</span></button></div></div> })}
    <form className="row" style={{ marginTop: 18 }} onSubmit={(e) => { e.preventDefault(); const label = name.trim(); if (!label || w.tasks.length >= MAX.tasks) return; set({ ...w, tasks: [...w.tasks, { id: newId(), label, due: '', done: false }] }); setName('') }}><div style={{ flex: '1 1 240px' }}><Words label="Add your own task" max={120} value={name} onSet={setName} /></div><button className="btn alt" style={{ alignSelf: 'end' }}>Add it</button></form>
    <div style={{ marginTop: 18 }}><Ics w={w} today={today} /></div></div>
}

// ---- Messages ----------------------------------------------------------------------------------
export function Messages({ w }: PanelProps) {
  const list = w.options.filter((o) => o.status !== 'out' && w.cats.find((c) => c.id === o.cat)?.on), [who, setWho] = useState(''), [kind, setKind] = useState<MessageId>('quote'), [share, setShare] = useState(false), [text, setText] = useState<string | null>(null), [msg, setMsg] = useState(''), id = useId()
  const o = list.find((x) => x.id === who) ?? list[0]
  if (!o) return <div className="card"><h2>Messages</h2><p>Add a vendor first, and we will write the message for you.</p></div>
  const m = message(kind, w, o, share), body = text ?? m.body, fresh = () => { setText(null); setMsg('') }
  return <div className="card"><h2>Messages ready to send</h2><p>Each one is written from your plan. Edit it, then send it from your own email.</p>
    <div className="grid2"><Choice label="Vendor" value={o.id} of={Object.fromEntries(list.map((x) => [x.id, `${w.cats.find((c) => c.id === x.cat)?.label}: ${x.name || 'No name yet'}`]))} onSet={(v) => { setWho(v); fresh() }} /><Choice label="Message" value={kind} of={Object.fromEntries(MESSAGES) as Record<MessageId, string>} onSet={(v) => { setKind(v); fresh() }} /></div>
    {(kind === 'quote' || kind === 'flex') && <label className="tick"><input type="checkbox" checked={share} onChange={(e) => { setShare(e.target.checked); fresh() }} />Tell them what we set aside for this</label>}
    <p style={{ margin: '14px 0 6px' }}><strong>Subject:</strong> {m.subject}</p><label htmlFor={id}>Message</label><textarea id={id} rows={13} value={body} onChange={(e) => setText(e.target.value)} />
    <div className="row" style={{ marginTop: 14 }}><button className="btn" onClick={() => navigator.clipboard.writeText(body).then(() => setMsg('Copied.'), () => setMsg('Your browser blocked copying. Select the text and copy it.'))}>Copy the message</button><a className="btn alt" href={`mailto:?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(body)}`}>Open in my email</a>{o.website && <a href={o.website} target="_blank" rel="noopener noreferrer nofollow">Go to their website</a>}</div><p role="status">{msg}</p></div>
}

// ---- Paper copy --------------------------------------------------------------------------------
/** Only shows when printing or saving as a PDF. */
export function Paper({ w, today }: { w: Workspace; today: string }) {
  const t = totals(w), all = bills(w, today)
  return <div className="paper"><h1>Our wedding plan</h1><p>{[w.town && `${w.town}, ${w.state}`, w.date && longDate(w.date), `${w.guests} guests`, `printed ${longDate(today)}`].filter(Boolean).join(' · ')}</p>
    <p><strong>Budget {money(w.budgetCents)}. Estimated {money(t.estimated)}. Committed {money(t.committed)}. Paid {money(t.paid)}.</strong></p>
    <table><thead><tr><th>Budget</th><th>Planned</th><th>Estimated</th><th>Committed</th><th>Paid</th><th>Based on</th></tr></thead><tbody>{active(w).map((c) => <tr key={c.id}><td>{c.label}</td><td>{money(c.allocCents)}</td><td>{money(estimateOf(w, c.id).cents)}</td><td>{money(committedOf(w, c.id))}</td><td>{money(paidOf(w, c.id))}</td><td>{source(w, c.id)}</td></tr>)}</tbody></table>
    <table><thead><tr><th>Vendor</th><th>Status</th><th>Full cost</th><th>Price is</th><th>Still to ask</th><th>Phone</th></tr></thead><tbody>{active(w).flatMap((c) => w.options.filter((o) => o.cat === c.id && o.status !== 'out').map((o) => { const k = optionCost(o, w.guests); return <tr key={o.id}><td>{o.name} ({c.label})</td><td>{STATUS[o.status]}</td><td>{money(k.total)}</td><td>{o.priceCents === null ? '–' : BASIS[o.basis]}</td><td>{k.unknown.join(', ') || '–'}</td><td>{phoneText(o.phone)}</td></tr> }))}</tbody></table>
    {all.length > 0 && <table><thead><tr><th>Payment</th><th>Amount</th><th>Due</th><th>Paid</th></tr></thead><tbody>{all.map((b) => <tr key={b.id}><td>{b.option.name}, {b.label}</td><td>{money(b.cents)}</td><td>{longDate(b.due) || 'No date'}</td><td>{longDate(b.paidOn) || 'No'}</td></tr>)}</tbody></table>}
    <table><thead><tr><th>Task</th><th>By</th><th>Done</th></tr></thead><tbody>{timeline(w, today).map((x) => <tr key={x.id}><td>{x.label}</td><td>{longDate(x.due) || 'No date'}</td><td>{x.done ? 'Yes' : ''}</td></tr>)}</tbody></table>
    <p>Prices posted online are not quotes. Confirm every price and fee with the vendor. Howard Wedding Rentals</p></div>
}
