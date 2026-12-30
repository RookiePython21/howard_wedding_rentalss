import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Closing, DateInput, Dialog, Faq, NumberField, photo, PurchaseBox, Shell, usePlan, useSticky } from '../ui'
import { trackFreeBudget } from '../../services/analytics'
import { api, ApiError, attribution, keepSearch, loadDraft, newDraft, prerendering, saveDraft, track } from '../client'
import { cleanTown, dollars, PICKS, STATES, type Pick } from '../budget'
import { EARLY, sells, sellsEarly, type Wait } from '../gets'
import { heroKey, MainCta, Numbers, OfferHero, Relief, stickyFor, Wishes, type Latest } from '../offer'
import { NOTICE, NOTICE_VERSION } from '../notice'
import { meantEmail } from '../emailTypo'

const CTA = 'Email me my budget'
/** Real posted prices for one Kentucky town and 100 guests, read on December 23, 2026. Checked in tests/plan/budget.test.ts. */
export const EXAMPLE: [string, number, number, number][] = [['Catering', 1250, 2580, 3], ['Photographer', 1200, 2760, 5], ['DJ', 600, 2110, 4]]

function Example() {
  return <><p>One Kentucky town, 100 guests. Vendors posted these prices on their own sites on December 23, 2026.</p>
    <table className="ledger"><tbody>{EXAMPLE.map(([n, lo, hi, k]) => <tr key={n}><td>{n}<br /><span className="hint">From {k} posted prices</span></td><td>{dollars(lo)} to {dollars(hi)}</td></tr>)}
      <tr className="sum"><td>Total</td><td>{dollars(EXAMPLE.reduce((s, r) => s + r[1], 0))} to {dollars(EXAMPLE.reduce((s, r) => s + r[2], 0))}</td></tr></tbody></table>
    <p style={{ marginTop: 18 }}>Your email also lists each vendor with a phone number, website and posted price when we find them.</p></>
}

const looksRight = (e: string) => /^\S+@\S+\.\S{2,}$/.test(e.trim())
function Meant({ meant, onYes, onNo }: { meant: string; onYes: () => void; onNo: () => void }) {
  return <div className="note" role="alert" style={{ margin: '0 0 14px' }}><p style={{ overflowWrap: 'anywhere' }}>Did you mean <strong>{meant}</strong>?</p><div className="row" style={{ marginTop: 10 }}><button type="button" className="btn" onClick={onYes}>Yes, use that</button><button type="button" className="btn alt" onClick={onNo}>No, keep mine</button></div></div>
}
function FixEmail({ id, onFixed }: { id: string; onFixed: (email: string) => void }) {
  const [open, setOpen] = useState(false), [to, setTo] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [asked, setAsked] = useState(''), meant = asked === to ? null : meantEmail(to)
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('')
    if (!looksRight(to)) return setErr('Enter the right email address.')
    if (meant) return
    setBusy(true)
    try { const r = await api<{ email: string }>('budget-email', { id, email: to, notice: NOTICE_VERSION }); setOpen(false); setTo(''); onFixed(r.email) } catch (x) { setErr((x as ApiError).message) }
    setBusy(false)
  }
  if (!open) return <button type="button" className="link" onClick={() => setOpen(true)}>Wrong email? Change it</button>
  return <form onSubmit={send} noValidate style={{ marginTop: 14 }}><div className="field"><label htmlFor="fix">Correct email address</label><input id="fix" type="email" autoComplete="email" autoFocus value={to} onChange={(e) => { setTo(e.target.value); setErr('') }} /></div>
    {meant && looksRight(to) && <Meant meant={meant} onYes={() => setTo(meant)} onNo={() => setAsked(to)} />}<p className="err" role="alert" style={{ margin: err ? '0 0 12px' : 0 }}>{err}</p><button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send it here'}</button></form>
}

/** Easy picks, so nobody gets stuck for an exact number. */
const SPEND = [5000, 10000, 15000, 20000, 30000]
function Spend({ value, onChange }: { value: number | null; onChange: (n: number | null) => void }) {
  const [own, setOwn] = useState(false), box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (own) box.current?.querySelector('input')?.focus() }, [own])
  return <fieldset id="spend"><legend>What do you hope to spend in total? <span className="hint">A guess is fine.</span></legend>
    <div className="spend">{SPEND.map((n, i) => <button key={n} type="button" className="chip" aria-pressed={!own && value === n} onClick={() => { setOwn(false); onChange(n) }}>{dollars(n)}{i === SPEND.length - 1 ? '+' : ''}</button>)}<button type="button" className="chip" aria-pressed={own} onClick={() => { setOwn(true); onChange(null) }}>Other</button></div>
    {own && <div className="field" ref={box}><NumberField label="Your number" money value={value} onChange={onChange} /></div>}</fieldset>
}
interface Done { l: Latest; id: string; email: string }
interface Job { id: string; email: string; wait: Wait }
/** The offer comes first, the moment she asks. Her own total takes its place when the search ends. */
function Working({ job, onDone }: { job: Job; onDone: (d: Done) => void }) {
  const { id, wait } = job, { me } = usePlan(), [email, setEmail] = useState(job.email), [s, setS] = useState({ status: 'working', done: 0, total: wait.cats.length }), [slow, setSlow] = useState(false)
  const now = useRef(email); now.current = email
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }) }, [])
  useEffect(() => {
    if (s.status !== 'working') return
    const began = Date.now(); let stop = false, timer = 0
    const ask = async () => {
      const r = await api<typeof s>(`budget-status?id=${encodeURIComponent(id)}`).catch(() => null)
      if (stop) return
      if (r) setS(r)
      const age = Date.now() - began; if (age > 6 * 60_000) setSlow(true)
      if (age < 20 * 60_000) timer = window.setTimeout(ask, 8000)
    }
    timer = window.setTimeout(ask, 2500) // a town we checked lately is ready almost at once
    return () => { stop = true; window.clearTimeout(timer) }
  }, [id, s.status])
  const sent = s.status === 'sent'
  // A short pause lets an answer she just gave get saved first.
  useEffect(() => { if (!sent) return; const t = setTimeout(() => void api<Latest>('my-budget').then((l) => { if (l.summary) { onDone({ l, id, email: now.current }); setTimeout(() => window.scrollTo({ top: 0, behavior: 'instant' }), 60) } }).catch(() => undefined), 900); return () => clearTimeout(t) }, [sent, id, onDone])
  const l: Latest = { id, status: 'working', summary: null, offer: null, wait }, to = email ? <strong style={{ overflowWrap: 'anywhere' }}>{email}</strong> : 'you', early = sellsEarly(wait)
  return <><OfferHero l={l} onSaved={() => undefined} eye={<p className="eye">Your free budget is on its way by email.</p>}>
    <div id="working" className="sheet after"><div role="status"><h2>{sent ? 'Your free budget is ready' : `Checking prices near ${wait.town}`}</h2>
      <p>{sent ? <>We’re emailing it to {to}.</> : slow ? <>This one is taking longer than usual. We’ll email {to} as soon as it’s done.</> : <>This usually takes a few minutes. You can close this page. We’ll email {to}.</>}</p>
      {!sent && <><progress value={s.done} max={s.total} aria-label="Price check" /><p className="hint" style={{ margin: 0 }}>{s.done} of {s.total} done</p></>}</div><FixEmail id={id} onFixed={setEmail} /></div></OfferHero>
    {early && !me.quotes.budget.owned && <Relief things={wait.cats.length} />}
    {early && !me.quotes.budget.owned && <section><div className="wrap cols e"><div className="sheet"><h2 style={{ fontSize: 26 }}>What matters most to you?</h2><p>Tell us what to protect, and we’ll save somewhere else first.</p><Wishes auto cats={wait.cats} budget={wait.budget && wait.budget / 100} guests={wait.guests} keep={[]} onSaved={() => undefined} /></div>
      <PurchaseBox tier="budget" action={<MainCta o={null} wait={wait} />}><p>{EARLY}</p></PurchaseBox></div></section>}</>
}
function Sent({ d }: { d: Done }) {
  const [email, setEmail] = useState(d.email), s = d.l.summary!
  return <section id="estimate"><div className="wrap cols e"><div><h2>What vendors near {s.town} charge</h2><p>We sent the full vendor list and prices {email ? <>to <strong style={{ overflowWrap: 'anywhere' }}>{email}</strong></> : 'by email'}. If you do not see it in a few minutes, check your spam folder.</p><FixEmail id={d.id} onFixed={setEmail} /></div><div className="sheet"><Numbers s={s} /></div></div></section>
}

function Intake({ onJob }: { onJob: (j: Job) => void }) {
  const { me, ready } = usePlan()
  const [town, setTown] = useState(''), [state, setState] = useState(''), [guests, setGuests] = useState<number | null>(null), [picks, setPicks] = useState<Pick[]>([]), [money, setMoney] = useState<number | null>(null), [date, setDate] = useState(''), [email, setEmail] = useState('')
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [ask, setAsk] = useState(false), [kept, setKept] = useState(''), meant = kept === email ? null : meantEmail(email), started = useRef(false)
  const begin = () => { if (!started.current) { started.current = true; track('report_start') } }
  const stop = (m: string, field: string) => { setErr(m); document.querySelector<HTMLElement>(`#intake ${field}`)?.focus() }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('')
    if (!cleanTown(town)) return stop('Enter the town for your wedding.', '#town')
    if (!state) return stop('Choose a state.', '#state')
    if (!guests) return stop('Enter a guest count. A rough number is fine.', '#guests input')
    if (!money) return stop('Pick what you hope to spend. Your best guess is fine.', document.querySelector('#spend input') ? '#spend input' : '#spend button')
    if (!picks.length) return stop('Pick at least one thing you need.', '.picks input')
    if (!looksRight(email)) return stop('Enter the email address for your budget.', '#email')
    if (meant) { setAsk(true); return stop('', '#email') }
    setBusy(true)
    try {
      const r = await api<{ id: string; total: number; search: string }>('budget', { town, state, guests, budget: Math.round(money), date: date || null, categories: picks, email, notice: NOTICE_VERSION, attribution: attribution() })
      keepSearch(r.search); track('report_complete'); trackFreeBudget()
      if (!loadDraft()) saveDraft({ ...newDraft({ guests, budgetCents: Math.round(money) * 100 }), date })
      onJob({ id: r.id, email: email.trim(), wait: { town: town.trim(), guests, budget: Math.round(money) * 100, cats: picks } }); return
    } catch (x) { setErr((x as ApiError).message) }
    setBusy(false)
  }
  return <form id="intake" className="sheet budget" onSubmit={submit} onFocus={begin} noValidate>
    <div className="trio">
      <div className="field"><label htmlFor="town">Wedding town</label><input id="town" autoComplete="address-level2" maxLength={50} value={town} onChange={(e) => { setTown(e.target.value); setErr('') }} /></div>
      <div className="field"><label htmlFor="state">State</label><select id="state" autoComplete="address-level1" value={state} onChange={(e) => { setState(e.target.value); setErr('') }}><option value="">Pick</option>{STATES.map((s) => <option key={s}>{s}</option>)}</select></div>
      <div className="field" id="guests"><NumberField label="Guests" value={guests} onChange={(n) => { setGuests(n); setErr('') }} max={5000} /></div></div>
    <Spend value={money} onChange={(n) => { setMoney(n); setErr('') }} />
    <fieldset><legend>What do you need prices for?</legend><div className="picks">{PICKS.map(([id, label]) => <label key={id} className="tick"><input type="checkbox" checked={picks.includes(id)} onChange={() => { setPicks(picks.includes(id) ? picks.filter((p) => p !== id) : [...picks, id]); setErr('') }} />{label}</label>)}</div></fieldset>
    <div className="duo"><div className="field"><label htmlFor="email">Where should we send it?</label><input id="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onBlur={() => setAsk(true)} onChange={(e) => { setEmail(e.target.value); setErr(''); setAsk(false) }} /></div>
      <div className="field"><label htmlFor="wdate">Wedding date (optional)</label><DateInput id="wdate" value={date} onSet={setDate} /></div></div>
    {ask && meant && looksRight(email) && <Meant meant={meant} onYes={() => { setEmail(meant); setAsk(false) }} onNo={() => setKept(email)} />}
    <p className="err" role="alert" style={{ margin: err ? '0 0 12px' : 0 }}>{err}</p>
    {ready && !me.budgetsOpen ? <p className="note">Budgets are not open right now. Please check back soon.</p> : <button id="build" className="btn" style={{ width: '100%' }} disabled={busy}>{busy ? 'Sending…' : CTA}</button>}
    <p className="hint" style={{ margin: '12px 0 0' }}>{NOTICE} <Link to="/privacy">Privacy</Link></p></form>
}

/** Coming back from checkout reloads the page. She should land on her own offer, not an empty form. */
let first = true
const cameBack = () => { const was = first; first = false; return was && !prerendering() && (new URLSearchParams(window.location.search).get('checkout') === 'canceled' || (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'back_forward') }
export default function Cost() {
  const [job, setJob] = useState<Job | null>(null)
  useEffect(() => { if (!cameBack()) return; void api<Latest>('my-budget').then((l) => { if (l.id && l.summary) setDone({ l, id: l.id, email: '' }); else if (l.id && l.wait) setJob({ id: l.id, email: '', wait: l.wait }) }).catch(() => undefined) }, [])
  const [done, setDone] = useState<Done | null>(null), { offer = null } = done?.l ?? {}, saved = useCallback((l: Latest) => { setDone((d) => d && { ...d, l }); window.scrollTo({ top: 0, behavior: 'instant' }) }, [])
  const sticky = useSticky(done || job ? '#main-cta' : '#build', done ? stickyFor(offer, false) : job ? stickyFor(null, false, job.wait) : <a className="btn" href="#intake">Get my free budget</a>, heroKey(offer, job?.wait))
  return <Shell title="How Much Will My Wedding Cost? Free Local Budget" description="Enter your town and guest count and pick what you need. We check what local wedding vendors post and email you an approximate budget with the vendor list. Free." sticky={sticky}>
    {done ? <><OfferHero l={done.l} onSaved={saved} /><Sent d={done} />{sells(offer) && <Relief things={done.l.summary!.rows.length} />}{sells(offer) && <section><div className="wrap" style={{ maxWidth: 720 }}><PurchaseBox tier="budget" action={<MainCta o={offer} />}><p><Link to="/plan/budget-planner#see">See an example first</Link></p></PurchaseBox></div></section>}</> : job ? <Working job={job} onDone={setDone} /> :
    <section className="hero photo fill" style={photo('reception')}><div className="wrap cols h"><div className="intro">
      <p className="eye">Free vendor list and wedding budget</p><h1>What will your <em>wedding cost?</em></h1><p className="lede">Tell us your town and what you need. We email you a free list of vendors near you with the prices they post, and an estimate of your total.</p>
      <div className="row"><a className="btn up" href="#intake">Get my free budget</a><Dialog label="See an example" title="A real example">{(close) => <><Example /><div className="row"><button className="btn" onClick={() => { close(); setTimeout(() => document.querySelector<HTMLInputElement>('#town')?.focus(), 50) }}>Get my free budget</button></div></>}</Dialog></div>
    </div><Intake onJob={setJob} /></div></section>}
    <section><div className="wrap cols e"><div><h2>Prices from vendors near you</h2><p>We look for up to five vendors for each thing you pick, then read the prices on their own websites. National averages never go into your budget.</p><p>Your email has the budget first, then every vendor we used, with a phone number, website and posted price when we find them.</p></div><div className="sheet"><Example /></div></div></section>
    <section className="band"><div className="wrap cols e"><div><h2>How the numbers work</h2><p>We average the prices vendors post for each thing you need. The low end is $1,000 under that average and the high end is $1,000 over it. The low end never goes below the cheapest price we found.</p><p>It is an approximate budget, not a quote. If nobody nearby posts a price, we say so and leave it out.</p></div><div><h2>Your privacy</h2><p>We use your answers to build your budget and email it. We erase the request after 30 days, or move it into your planner if you buy one. We also send planning tips and offers. Every one has an unsubscribe link.</p></div></div></section>
    <Faq items={[['How long does it take?', 'Usually a few minutes. You can close the page once you have asked, and the budget comes by email.'], ['We are not sure about our guest count.', 'Use your best guess. It mostly changes the catering price. You can ask again with a new number.'], ['Can I book at these prices?', 'Ask each vendor first. Many post a starting price, and tax, tips and travel are often extra.'], ['Do vendors pay to be listed?', 'No.'], ['Is this only for Howard Wedding Rentals customers?', 'No. Use it for a wedding in any US state.']]} />
    {!done && !job && <Closing bg="bride" title={<>Know the number <em>before you call</em></>} text="Your town, a rough guest count and a rough budget are enough to start."><a className="btn" href="#intake">Get my free budget</a></Closing>}
  </Shell>
}
