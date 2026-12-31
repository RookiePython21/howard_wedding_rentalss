// The $27 offer, worked out from the couple's own free search. Anyone we can price sees it. If the total is over her number,
// the gap is in the headline, before she pays.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api, ApiError, track } from './client'
import { dollars, PICK_LABEL, span, verdict, type Pick, type Summary } from './budget'
import { offerOf, type Offer } from './build'
import { creditLine } from './catalog'
import { EARLY, GETS, legwork, say, sayWait, sells, sellsEarly, type Wait } from './gets'
import { sampleFound } from './samplePlan'
import { BuyButton, NumberField, photo, usePlan } from './ui'
import { Keep, PlanCard } from './wedding'

export interface Latest { id: string | null; status: string; summary: Summary | null; offer: Offer | null; wait?: Wait | null }
/** What to say now: about her finished search, or the one still running. */
const words = (o: Offer | null, w?: Wait | null) => (!o && w ? sayWait(w) : say(o))
export const Gets = () => <ul className="gets">{GETS.map(([t]) => <li key={t}>{t}</li>)}</ul>

/** Where the planning numbers come from. Each was read on its own page on December 28, 2026. */
const HARD: [string, string, string, string][] = [
  ['528 hours', 'is how long the average couple spends planning a wedding.', 'Minted study of 2,000 people, 2019', 'https://www.foxnews.com/lifestyle/engaged-couples-spend-an-enormous-amount-of-time-planning-their-weddings-study-finds'],
  ['52%', 'of couples picked the word “stressful” to describe planning.', 'Zola survey, 2025', 'https://www.zola.com/expert-advice/2025-wedding-trends-zolas-first-look-report-data-deep-dive'],
  ['60%', 'say their top stress is making a real budget match what they see online.', 'Zola survey, 2026', 'https://www.zola.com/expert-advice/the-first-look-report-2026'],
]
const SWAPS: [string, string][] = [
  ['Search for vendors one website at a time', 'Local options to choose from, already found'],
  ['Call and email just to learn a price', 'Posted prices and phone numbers in one place'],
  ['Redo the math every time a price changes', 'The total updates by itself'],
  ['Start over when someone is booked', 'Swap in a backup with one tap'],
  ['Stare at a blank email', 'Copy, paste and send'],
]
/** The stress she has now, next to what the plan takes off her. `things` is how many she asked about. */
export function Relief({ things = 7 }: { things?: number }) {
  const k = legwork(things)
  return <section id="relief"><div className="wrap"><h2>This should be the happy part</h2><p>You’re engaged. Then come the searching, the calls and the math. We can take a lot of that off you.</p>
    <table className="relief"><thead><tr><th scope="col">On your own</th><th scope="col">With your $27 plan</th></tr></thead><tbody>{SWAPS.map(([a, b]) => <tr key={a}><td>{a}</td><td>{b}</td></tr>)}
      <tr className="sum"><td>{k.time[0].toUpperCase() + k.time.slice(1)} of checking</td><td>Usually under 5 minutes</td></tr></tbody></table>
    <p className="hint">We list up to five vendors for each thing. For {things} things, that’s up to {k.vendors}. We guessed 10 minutes for each one. Your free list shows who we found. The $27 plan suggests a mix to fit your number, lines up backups and writes your emails. You send them, meet the vendors and choose who to book.</p>
    <ul className="hard">{HARD.map(([n, t, by, url]) => <li key={n}><strong>{n}</strong><span>{t}</span><a className="hint" href={url} target="_blank" rel="noreferrer">{by}</a></li>)}</ul></div></section>
}

/** Her number, guest count and what she will not give up. `auto` only asks what to keep and saves as she goes, for the wait. */
export function Wishes({ cats, budget, guests, keep: first, auto, onSaved, button = 'Check again, free' }: { cats: Pick[]; budget: number | null; guests: number; keep: Pick[]; auto?: boolean; onSaved: (l: Latest) => void; button?: string }) {
  const [money, setMoney] = useState(budget), [n, setN] = useState<number | null>(guests), [keep, setKeep] = useState(first), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), touched = useRef(false)
  const send = async () => { setBusy(true); setMsg(''); try { const r = await api<Latest>('wishes', { ...(auto ? {} : { budget: money ? Math.round(money) : null, guests: n || guests }), keep }); setMsg('Saved.'); onSaved(r) } catch (e) { setMsg((e as ApiError).message) } setBusy(false) }
  useEffect(() => { if (!auto || !touched.current) return; const t = setTimeout(() => void send(), 600); return () => clearTimeout(t) }, [keep]) // eslint-disable-line react-hooks/exhaustive-deps
  const did = <T,>(f: (v: T) => void) => (v: T) => { touched.current = true; f(v) }
  return <form className="wishes" onSubmit={(e) => { e.preventDefault(); if (!money) return setMsg('Enter the total you hope to spend.'); void send() }} noValidate>
    {!auto && <div className="duo"><div className="field"><NumberField label="What do you hope to spend in total?" money value={money} onChange={setMoney} /></div><div className="field"><NumberField label="Guests" value={n} max={5000} onChange={setN} /></div></div>}
    <Keep cats={cats.map((id) => ({ id, label: PICK_LABEL[id] }))} keep={keep} onKeep={did(setKeep)} />
    {!auto && <button className="btn" disabled={busy}>{busy ? 'Checking…' : button}</button>}<p role="status" className={msg === 'Saved.' || !msg ? 'hint' : 'err'} style={{ margin: msg ? '10px 0 0' : 0 }}>{auto && msg === 'Saved.' ? 'Saved. We’ll build around that.' : msg}</p></form>
}

/** The main button: buy once there is a priced wedding, otherwise the free step that comes first. Owners always get their plan. */
export function MainCta({ o, wait }: { o: Offer | null; wait?: Wait | null }) {
  const { me } = usePlan(), { pathname } = useLocation(), text = words(o, wait).cta
  if (me.quotes.budget.owned || sells(o)) return <BuyButton tier="budget" />
  if (!o && sellsEarly(wait)) return <BuyButton tier="budget" say="Build my wedding" />
  if (o?.state === 'nobudget') return <a className="btn" href="#wishes">{text}</a>
  // On the free page itself a router link would do nothing, so load it again for an empty form.
  return pathname === '/plan/cost' ? <a className="btn" href="/plan/cost">{text}</a> : <Link className="btn" to="/plan/cost">{text}</Link>
}
/** Follows her down the page. It does what the main button does, so one tap opens checkout. */
export const stickyFor = (o: Offer | null, owned: boolean, wait?: Wait | null): ReactNode => (owned ? null : <MainCta o={o} wait={wait} />)

export const heroKey = (o: Offer | null, wait?: Wait | null) => (o ? `${o.state}:${o.total}` : wait ? 'wait' : 'none')
export function OfferHero({ l, onSaved, eye, children }: { l: Latest | null; onSaved: (l: Latest) => void; /** Above the headline. */ eye?: ReactNode; children?: ReactNode }) {
  const { me } = usePlan(), o = l?.offer ?? null, wait = o ? null : l?.wait ?? null, early = sellsEarly(wait), s = words(o, wait), q = me.quotes.budget, sample = useMemo(() => offerOf(sampleFound(), ['photographers']), []), sold = sells(o), asks = !q.owned && o?.state === 'nobudget'
  const cats = l?.summary?.rows.map((r) => r.category) ?? []
  // `instant` is the offer during the search, `total` is the one with her own number on it.
  useEffect(() => { if (sold || early) track('offer_view', 'budget', sold ? 'total' : 'instant') }, [sold, early])
  const form = o && <Wishes key={`${o.budget}:${o.guests}:${o.keep}`} cats={cats} budget={o.budget === null ? null : o.budget / 100} guests={o.guests} keep={o.keep} onSaved={onSaved} button={o.state === 'nobudget' ? 'Check my number, free' : undefined} />
  const terms = q.owned ? 'You already own this.' : q.prior ? creditLine(q) : sold ? `One payment. No subscription.${o!.state === 'short' ? ' This total is over your number.' : ''}` : early ? `One payment. No subscription. ${EARLY}` : 'The check is free. You see your total before you pay.'
  // Someone who already paid is never sold it again.
  if (q.owned) return <section className="hero photo offer" style={photo('reception')}><div className="wrap cols h"><div className="intro">{eye}<h1>This plan is <em>already yours.</em></h1><p className="lede">There is nothing to buy. Open your plan to see your vendors and choose who to book.</p><div id="main-cta" className="row"><MainCta o={o} wait={wait} /></div></div><div>{children}</div></div></section>
  return <section className="hero photo offer" style={photo('reception')}><div key={heroKey(o, wait)} className={`wrap cols h${o || wait ? ' swapin' : ''}`}><div className="intro">{eye}<h1>{s.title[0]} <em>{s.title[1]}</em></h1><p className="lede">{s.text}</p>
      {asks ? <>{s.notes.length > 0 && <ul className="facts">{s.notes.map((x) => <li key={x}>{x}</li>)}</ul>}<div id="wishes" className="sheet">{form}</div><div id="main-cta" /></> : <>
        {o?.state === 'thin' ? <ul className="facts">{s.notes.map((x) => <li key={x}>{x}</li>)}</ul> : wait && !early ? null : <><p className="getshead">For $27, one time, you get:</p><Gets /></>}
        <div id="main-cta" className="row"><MainCta o={o} wait={wait} /></div>{!(wait && !early) && <p className="hint">{terms}</p>}</>}</div>
    <div>{sold ? <><PlanCard o={o!} />{s.help && <p className="note" style={{ margin: '12px 0 0' }}>{s.help}</p>}{s.notes.filter((x) => !x.startsWith('That leaves')).map((x) => <p key={x} className="note" style={{ margin: '12px 0 0' }}>{x}</p>)}<details className="sheet tweak"><summary>Change my number, guests or what I’ll keep</summary>{form}</details></> : asks ? <div className="sheet"><h2 style={{ fontSize: 26 }}>Here’s what $27 gets you</h2><Gets /></div> : wait ? <>{children}<div style={{ marginTop: 16 }}><PlanCard o={sample} sample /></div></> : <PlanCard o={sample} sample />}{!wait && children}</div></div></section>
}

/** What local vendors charge on average, against her own budget. */
export function Numbers({ s }: { s: Summary }) {
  const v = verdict(s), n = s.total.counted, all = s.rows.length, rest = s.rows.filter((r) => !r.range).map((r) => PICK_LABEL[r.category].toLowerCase())
  if (!n) return <p style={{ margin: 0 }}>None of the vendors we found near {s.town} post prices. Your email has their contact details and a message that asks each one for a full quote.</p>
  return <><table className="ledger"><tbody>
    {s.rows.map((r) => <tr key={r.category}><th scope="row">{PICK_LABEL[r.category]}<br /><span className="hint">{r.range ? (r.range.priced === 1 ? 'From the only posted price' : `Average of ${r.range.priced} posted prices`) : r.found ? 'No posted prices found' : 'No vendors found'}</span></th><td>{r.range ? `${dollars(r.range.mean)}` : '–'}</td></tr>)}
    <tr className={s.budget === null ? 'sum' : undefined}><th scope="row">{n < all ? `Average cost for ${n} of ${all} things` : 'Average cost'}</th><td>{dollars(s.total.mean)}</td></tr>
    {s.budget !== null && <><tr><th scope="row">Your wedding budget</th><td>{dollars(s.budget)}</td></tr><tr className="sum"><th scope="row">{v.kind === 'over' ? 'Over budget by about' : 'Left for everything else'}</th><td>{dollars(v.by)}</td></tr></>}
  </tbody></table>
    <p className="hint" style={{ margin: '12px 0 0' }}>Likely range {span(s.total)} for {s.guests} guests near {s.town}, {s.state}. These come from posted prices, not quotes.{rest.length ? ` There was no price for ${rest.join(', ')}, so the full cost will be higher.` : ''}</p></>
}
