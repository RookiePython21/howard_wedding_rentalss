// The $27 offer, worked out from the couple's own free search. Anyone we can price sees it. If the total is over her number,
// the gap is in the headline, before she pays.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError, track } from './client'
import { dollars, PICK_LABEL, span, verdict, type Pick, type Summary } from './budget'
import { offerOf, type Offer } from './build'
import { creditLine } from './catalog'
import { GETS, say, sells } from './gets'
import { sampleFound } from './samplePlan'
import { BuyButton, NumberField, photo, usePlan } from './ui'
import { Keep, PlanCard } from './wedding'

export interface Latest { id: string | null; status: string; summary: Summary | null; offer: Offer | null }
export const Gets = () => <ul className="gets">{GETS.map(([t]) => <li key={t}>{t}</li>)}</ul>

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
export function MainCta({ o }: { o: Offer | null }) {
  const { me } = usePlan()
  if (me.quotes.budget.owned || sells(o)) return <BuyButton tier="budget" />
  return o?.state === 'nobudget' ? <a className="btn" href="#wishes">{say(o).cta}</a> : <Link className="btn" to="/plan/cost">{say(o).cta}</Link>
}
export const stickyFor = (o: Offer | null, owned: boolean): ReactNode => (owned ? null : sells(o) ? <a className="btn" href="#buy-budget">{say(o).cta}</a> : <MainCta o={o} />)

export function OfferHero({ l, onSaved, children }: { l: Latest | null; onSaved: (l: Latest) => void; children?: ReactNode }) {
  const { me } = usePlan(), o = l?.offer ?? null, s = say(o), q = me.quotes.budget, sample = useMemo(() => offerOf(sampleFound(), ['photographers']), []), sold = sells(o), asks = !q.owned && o?.state === 'nobudget'
  const cats = l?.summary?.rows.map((r) => r.category) ?? []
  useEffect(() => { if (sold) track('offer_view', 'budget') }, [sold])
  const form = o && <Wishes key={`${o.budget}:${o.guests}:${o.keep}`} cats={cats} budget={o.budget === null ? null : o.budget / 100} guests={o.guests} keep={o.keep} onSaved={onSaved} button={o.state === 'nobudget' ? 'Check my number, free' : undefined} />
  const terms = q.owned ? 'You already own this.' : q.prior ? creditLine(q) : sold ? `One payment. No subscription.${o!.state === 'short' ? ' This total is over your number.' : ''}` : 'The check is free. You see your total before you pay.'
  return <section className="hero photo offer" style={photo('reception')}><div key={o ? `${o.state}:${o.total}` : 'none'} className={`wrap cols h${o ? ' swapin' : ''}`}><div className="intro"><h1>{s.title[0]} <em>{s.title[1]}</em></h1><p className="lede">{s.text}</p>
      {asks ? <>{s.notes.length > 0 && <ul className="facts">{s.notes.map((x) => <li key={x}>{x}</li>)}</ul>}<div id="wishes" className="sheet">{form}</div><div id="main-cta" /></> : <>
        {o?.state === 'thin' ? <ul className="facts">{s.notes.map((x) => <li key={x}>{x}</li>)}</ul> : <><p className="getshead">For $27, one time, you get:</p><Gets /></>}
        <div id="main-cta" className="row"><MainCta o={o} /></div><p className="hint">{terms}</p></>}</div>
    <div>{sold ? <><PlanCard o={o!} />{s.help && <p className="note" style={{ margin: '12px 0 0' }}>{s.help}</p>}{s.notes.filter((x) => !x.startsWith('That leaves')).map((x) => <p key={x} className="note" style={{ margin: '12px 0 0' }}>{x}</p>)}<details className="sheet tweak"><summary>Change my number, guests or what I’ll keep</summary>{form}</details></> : asks ? <div className="sheet"><h2 style={{ fontSize: 26 }}>Here’s what $27 gets you</h2><Gets /></div> : <PlanCard o={sample} sample />}{children}</div></div></section>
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
