// The first screen of the $27 plan: her wedding, one vendor for each thing, inside her number. The sales page shows this
// same screen with a made-up couple. The picking is in build.ts.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { usd } from './catalog'
import { NumberField } from './ui'
import type { Offer } from './build'
import { backups, buildWedding, offerFor, swapTo, withKeep } from './build'
import { list, say } from './gets'
import { active, book, isBooked, longDate, message, optionCost, totals, type Option, type Workspace } from './workspace'

const money = (c: number) => usd(Math.round(c / 100) * 100)
const phone = (d: string) => (/^\d{10}$/.test(d) ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d)

/** The built wedding as a short list. Used on the offer, where the vendors' names come with the plan. */
export function PlanCard({ o, sample }: { o: Offer; sample?: boolean }) {
  return <div className="sheet built"><p className="tag">{sample ? 'Example: a made-up couple' : 'Built from posted prices near you'}</p>
    <h2>{sample ? `Their ${money(o.budget!)} wedding` : o.state === 'short' ? 'The closest we found' : `Your ${money(o.budget!)} wedding`}</h2>
    <ul className="picksum">{o.lines.map((l) => <li key={l.cat}><span>{l.label}{l.kept && <em>{sample ? 'They kept this' : 'You kept this'}</em>}</span><strong>{money(l.cents)}</strong></li>)}</ul>
    <div className="sum"><span>Total</span><strong>{money(o.total)}</strong></div>
    {o.state === 'short' && <div className="sum gap"><span>Over your {money(o.budget!)}</span><strong>{money(o.total - o.budget!)}</strong></div>}
    <p className="hint">{o.budget! > o.total ? `${money(o.budget! - o.total)} left for ${o.missing.length ? `${list(o.missing.map((x) => (x === 'DJ' ? x : x.toLowerCase())))}, plus ` : ''}tax, tips and fees. ` : ''}{sample ? 'Your plan uses real vendors near your town.' : `These are suggestions, and you can swap them. ${o.backups ? `${o.backups} of them ${o.backups === 1 ? 'has' : 'have'} a backup ready.` : 'We’ll look for backups in the second search.'}`}</p></div>
}

function Email({ w, o, onSent }: { w: Workspace; o: Option; onSent: () => void }) {
  const m = message('first', w, o, true), [text, setText] = useState(m.body), [msg, setMsg] = useState('')
  const copy = () => navigator.clipboard.writeText(text).then(() => { setMsg('Copied. Paste it into the contact form on their website.'); onSent() }, () => setMsg('Your browser blocked copying. Select the text and copy it.'))
  return <div className="mailbox"><p><strong>Subject:</strong> {m.subject}</p><textarea aria-label={`Email to ${o.name}`} rows={11} value={text} onChange={(e) => setText(e.target.value)} />
    <div className="row"><button className="btn" onClick={copy}>Copy this email</button><a href={`mailto:?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(text)}`} onClick={onSent}>Open in my email</a>{o.website && <a href={o.website} target="_blank" rel="noopener noreferrer nofollow">Go to their website</a>}</div><p role="status" className="hint">{msg}</p></div>
}
function Quote({ w, o, set }: { w: Workspace; o: Option; set: (w: Workspace) => void }) {
  const [n, setN] = useState<number | null>(null)
  return <form className="quote" onSubmit={(e) => { e.preventDefault(); if (n) set({ ...w, cats: w.cats.map((c) => (c.id === o.cat ? { ...c, allocCents: Math.round(n * 100) } : c)), options: w.options.map((x) => (x.id === o.id ? { ...x, basis: 'quoted' as const, perGuest: false, priceCents: Math.round(n * 100), highCents: null, minimumCents: null, fees: x.fees.map((f) => ({ ...f, state: 'included' as const, value: null })) } : x)) }) }}>
    <NumberField label="They wrote back? Type their full price, with tax and fees" money value={n} onChange={setN} /><button className="btn alt" disabled={!n}>Use this price</button></form>
}

function Thing({ w, set, cat, demo }: { w: Workspace; set: (w: Workspace) => void; cat: string; demo?: boolean }) {
  const [open, setOpen] = useState(''), c = w.cats.find((x) => x.id === cat)!, booked = w.options.find((o) => o.cat === cat && o.status === 'booked'), o = booked ?? w.options.find((x) => x.cat === cat && x.status === 'chosen'), rest = backups(w, cat).filter((x) => x.option.status !== 'booked')
  const asked = (id: string) => !!w.edits[`asked-${id}`]?.done, sent = (id: string) => { if (!asked(id)) set({ ...w, edits: { ...w.edits, [`asked-${id}`]: { done: true } } }) }
  const swap = (id: string) => { setOpen(''); set(swapTo(w, id)) }
  if (!o) { // nobody posts a price, so the plan says so and helps her ask
    const ask = w.options.filter((x) => x.cat === cat && x.status !== 'out')
    return <article className="card thing"><h3>{c.label}</h3>{rest.length ? <p>Pick one to put it in your total.</p> : <p>We found no posted price near you, so this is <strong>not in your total</strong>. {ask.length ? 'Ask these vendors:' : 'Add a vendor on the Vendors tab.'}</p>}
      {ask.slice(0, 5).map((x) => { const k = optionCost(x, w.guests).total; return <div key={x.id} className="other"><div><strong>{x.name}</strong><span className="hint">{x.place}{k !== null ? ` · ${money(k)}` : ''}</span></div>{k !== null ? <button className="link" onClick={() => swap(x.id)}>Pick</button> : <button className="link" aria-expanded={open === x.id} onClick={() => setOpen(open === x.id ? '' : x.id)}>{asked(x.id) ? 'Email copied' : 'Get the email'}</button>}{open === x.id && <Email w={w} o={x} onSent={() => sent(x.id)} />}</div> })}</article>
  }
  const k = optionCost(o, w.guests), first = rest[0], left = totals(w).left, diff = (x: number) => { const d = x - (k.total ?? 0); return `${Math.abs(d) < 50 ? 'Same price' : d < 0 ? `${money(-d)} less` : `${money(d)} more`}${left !== null && left >= 0 && d > left ? ', puts you over' : ''}` }
  return <article className={`card thing${booked ? ' done' : ''}`}><p className="tag">{c.label}{booked ? <em>Booked</em> : c.priority === 'must' && <em>{demo ? 'They kept this' : 'You kept this'}</em>}</p>
    <div className="vhead"><div><h3>{o.name || 'No name yet'}</h3><p className="hint">{o.place}</p></div><div className="vcost"><strong>{k.total === null ? '–' : money(k.total)}</strong><span className="hint">{o.basis === 'posted' ? (o.highCents !== null ? 'Middle of their posted range' : 'Posted price') : o.basis === 'quoted' ? 'Their quote' : o.basis === 'signed' ? 'Signed' : 'Your guess'}</span></div></div>
    {o.basis === 'posted' && (o.notes || o.includes) && <p className="hint">{[o.notes, o.includes].filter(Boolean).map((x) => `${x.replace(/[.\s]+$/, '')}.`).join(' ')}{o.checkedOn ? ` We checked on ${longDate(o.checkedOn)}.` : ''}</p>}
    <div className="links">{o.phone && <a href={`tel:${o.phone}`}>{phone(o.phone)}</a>}{o.website && (demo ? <span>Website</span> : <a href={o.website} target="_blank" rel="noopener noreferrer nofollow">Website</a>)}{o.pricePage && <a href={o.pricePage} target="_blank" rel="noopener noreferrer nofollow">See their price</a>}</div>
    {!booked && <div className="row acts"><button className="btn" aria-expanded={open === 'mail'} onClick={() => setOpen(open === 'mail' ? '' : 'mail')}>{asked(o.id) ? 'See the email again' : 'Get the email to send'}</button>{!demo && <button className="link" onClick={() => { if (window.confirm(`Mark ${o.name || 'this vendor'} as booked?`)) set(book(w, o.id)) }}>We booked them</button>}</div>}
    {open === 'mail' && <><Email key={o.id} w={w} o={o} onSent={() => sent(o.id)} />{!demo && <Quote w={w} o={o} set={set} />}</>}
    {!booked && (first ? <div className="other"><div><span className="tag">Backup</span><strong>{first.option.name || 'No name yet'}</strong><span className="hint">{money(first.cents)} · {diff(first.cents)}</span></div><button className="link" onClick={() => swap(first.option.id)}>Swap</button></div> : <p className="hint">No backup with a posted price yet.</p>)}
    {!booked && rest.length > 1 && <details open={open === 'more'} onToggle={(e) => { const on = (e.target as HTMLDetailsElement).open; if (on !== (open === 'more')) setOpen(on ? 'more' : '') }}><summary>{rest.length - 1} more {rest.length === 2 ? 'choice' : 'choices'}</summary>{rest.slice(1).map((x) => <div key={x.option.id} className="other"><div><strong>{x.option.name || 'No name yet'}</strong><span className="hint">{money(x.cents)} · {diff(x.cents)}</span></div><button className="link" onClick={() => swap(x.option.id)}>Swap</button></div>)}</details>}
  </article>
}

function Change({ w, set }: { w: Workspace; set: (w: Workspace) => void }) {
  const [money, setMoney] = useState(w.budgetCents === null ? null : w.budgetCents / 100), [guests, setGuests] = useState<number | null>(w.guests), [keep, setKeep] = useState(w.cats.filter((c) => c.on && c.priority === 'must').map((c) => c.id)), [said, setSaid] = useState('')
  const go = () => {
    const n = withKeep({ ...w, budgetCents: money === null ? null : Math.round(money * 100), guests: guests || w.guests }, keep), built = buildWedding(n), s = say(offerFor(n, []))
    set(built); setSaid(n.budgetCents !== null && totals(built).estimated > n.budgetCents ? `${s.title.join(' ')} ${s.notes.join(' ')}` : 'Done. Your plan is built around your new answers.')
  }
  return <div className="card"><h2>Change something? Build it again</h2><div className="grid2"><NumberField label="Your number" money value={money} onChange={setMoney} /><NumberField label="Guests" value={guests} max={5000} onChange={setGuests} /></div>
    <Keep cats={active(w).filter((c) => !isBooked(w, c.id))} keep={keep} onKeep={setKeep} /><button className="btn" onClick={go}>Build it again</button><p role="status" style={{ margin: said ? '14px 0 0' : 0 }}>{said}</p><p className="hint" style={{ margin: '10px 0 0' }}>This gives you new suggestions. Anyone you booked stays.</p></div>
}
export const Keep = <T extends string>({ cats, keep, onKeep }: { cats: { id: T; label: string }[]; keep: T[]; onKeep: (k: T[]) => void }) => <fieldset><legend>What won’t you give up?</legend><div className="chips">{cats.map((c) => <button key={c.id} type="button" className="chip" aria-pressed={keep.includes(c.id)} onClick={() => onKeep(keep.includes(c.id) ? keep.filter((k) => k !== c.id) : [...keep, c.id])}>{c.label}</button>)}</div></fieldset>

export function Wedding({ w, set, demo, more, waiting }: { w: Workspace; set: (w: Workspace) => void; demo?: boolean; more?: boolean; /** Their search is still running. */ waiting?: boolean }) {
  const t = totals(w), over = t.left !== null && t.left < 0, cats = active(w), asked = cats.filter((c) => w.options.some((o) => o.cat === c.id && w.edits[`asked-${o.id}`]?.done)).length, missing = t.missing.map((c) => (c.label === 'DJ' ? c.label : c.label.toLowerCase()))
  if (!w.options.length && waiting) return <div className="card"><h2>We’re building your wedding now</h2><p>Your vendors show up here by themselves, usually in a few minutes. You can close this page. We’ll email you when it’s done.</p></div>
  if (!w.options.length) return <div className="card"><h2>We need your vendors first</h2><p>Run the free search with your town, your number and what you need. Then we build your wedding here.</p><Link className="btn" to="/plan/cost">Run the free search</Link></div>
  // Lower prices from the second search, or from quotes, are offered and never swapped in by themselves.
  const better = over && !demo ? buildWedding(w) : null, saves = better ? t.estimated - totals(better).estimated : 0
  return <><div className={`card total${over ? ' over' : ''}`}><p className="tag">{demo ? 'Their wedding' : 'Your wedding'}</p><p className="bigsum">{money(t.estimated)}{w.budgetCents !== null && <small> of {money(w.budgetCents)}</small>}</p>
      <p>{t.left === null ? 'Add your number below and we’ll build to it.' : over ? `That’s ${money(-t.left)} over. Send the emails first: each one asks the vendor for a price closer to your budget.` : `${money(t.left)} left for ${missing.length ? `${list(missing)}, plus ` : ''}tax, tips and fees.`}{missing.length ? ` This leaves out ${list(missing)}, because we found no posted price.` : ''}</p>
      <p className="hint">These vendors are suggestions. {demo ? 'The couple chooses' : 'You choose'} who to book. The prices are what vendors post online, not quotes, so ask each one first.{!demo && asked ? ` You’ve copied ${asked} of ${cats.length} emails.` : ''}</p></div>
    {more && <p className="note" role="status">We’re searching again for lower prices. It takes a few minutes. New vendors show up as backups and choices below, and the vendors in your plan stay as they are.</p>}
    {better && saves >= 50_00 && <div className="note"><p>We can get your total down by <strong>{money(saves)}</strong> with the prices in your plan now.</p><button className="btn" onClick={() => set(better)}>Use the lower prices</button></div>}
    <div className="things">{cats.map((c) => <Thing key={c.id} w={w} set={set} cat={c.id} demo={demo} />)}</div>
    {!demo && <Change key={w.guests + ':' + w.budgetCents} w={w} set={set} />}</>
}
