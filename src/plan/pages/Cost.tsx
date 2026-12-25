import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { BuyButton, Closing, DateInput, Dialog, Faq, NumberField, photo, PurchaseBox, Shell, usePlan, useSticky } from '../ui'
import { trackFreeBudget } from '../../services/analytics'
import { api, ApiError, loadDraft, newDraft, saveDraft, track } from '../client'
import { cleanTown, dollars, PICKS, STATES, verdict, type Pick, type Summary } from '../budget'
import { Numbers, pitch } from '../offer'

const CTA = 'Email me my budget'
/** Real posted prices for one Kentucky town and 100 guests, read on December 23, 2026. Checked in tests/plan/budget.test.ts. */
export const EXAMPLE: [string, number, number, number][] = [['Catering', 1250, 2580, 3], ['Photographer', 1200, 2760, 5], ['DJ', 600, 2110, 4]]

function Example() {
  return <><p>One Kentucky town, 100 guests. Vendors posted these prices on their own sites on December 23, 2026.</p>
    <table className="ledger"><tbody>{EXAMPLE.map(([n, lo, hi, k]) => <tr key={n}><td>{n}<br /><span className="hint">From {k} posted prices</span></td><td>{dollars(lo)} to {dollars(hi)}</td></tr>)}
      <tr className="sum"><td>Total</td><td>{dollars(EXAMPLE.reduce((s, r) => s + r[1], 0))} to {dollars(EXAMPLE.reduce((s, r) => s + r[2], 0))}</td></tr></tbody></table>
    <p style={{ marginTop: 18 }}>Your email also lists each vendor with a phone number, website and posted price when we find them.</p></>
}

function Working({ id, email, town, total, onDone }: { id: string; email: string; town: string; total: number; onDone: (s: Summary) => void }) {
  const [s, setS] = useState({ status: 'working', done: 0, total }), [slow, setSlow] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.focus(); box.current?.scrollIntoView({ block: 'center' }) }, [])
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
    timer = window.setTimeout(ask, 8000)
    return () => { stop = true; window.clearTimeout(timer) }
  }, [id, s.status])
  const sent = s.status === 'sent', [mine, setMine] = useState<Summary | null>(null)
  useEffect(() => { if (sent) void api<{ summary: Summary | null }>('my-budget').then((r) => { setMine(r.summary); if (r.summary) { onDone(r.summary); setTimeout(() => window.scrollTo(0, 0), 60) } }).catch(() => undefined) }, [sent, onDone])
  const p = pitch(mine), over = mine && verdict(mine).kind === 'over'
  return <div id="intake" className="after"><div className="sheet" ref={box} tabIndex={-1} style={{ outline: 0 }}><div role="status">
    <h2>{sent ? (mine ? `Your ${town} estimate` : 'Your budget is on its way') : `Checking prices near ${town}`}</h2>
    {mine && <div style={{ marginBottom: 16 }}><Numbers s={mine} detail /></div>}<p className={sent ? 'last' : undefined}>{sent ? <>We sent {mine ? 'the vendor list and prices' : 'it'} to <strong>{email}</strong>. If you do not see it in a few minutes, check your spam folder.</> : slow ? <>This one is taking longer than usual. We will email <strong>{email}</strong> as soon as it is done.</> : <>We are reading what local vendors charge. This usually takes a few minutes, and you can close this page. We will email <strong>{email}</strong>.</>}</p>
    {!sent && <p className="hint">{s.done} of {s.total} done</p>}</div>
    </div>
    <PurchaseBox tier="budget"><p><strong>{p.title.join(' ')}</strong> {over ? p.text : mine ? p.text : 'Your vendors and prices move into it as soon as they are ready, so you can start now.'}</p><ul className="plain"><li>Compare your local vendors side by side.</li><li>Discover hidden expenses before you book.</li><li>Explore ways to lower the cost, based on what matters to you.</li><li>Track deposits, payments and booking deadlines.</li><li>See how your guest list changes the total.</li></ul><p><Link to="/plan/budget-planner">See inside first</Link></p></PurchaseBox></div>
}

function Intake({ onDone }: { onDone: (s: Summary) => void }) {
  const { me, ready } = usePlan()
  const [town, setTown] = useState(''), [state, setState] = useState(''), [guests, setGuests] = useState<number | null>(null), [picks, setPicks] = useState<Pick[]>([]), [money, setMoney] = useState<number | null>(null), [date, setDate] = useState(''), [email, setEmail] = useState(''), [tips, setTips] = useState(false)
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [job, setJob] = useState<{ id: string; total: number } | null>(null), started = useRef(false)
  const begin = () => { if (!started.current) { started.current = true; track('report_start') } }
  const stop = (m: string, field: string) => { setErr(m); document.querySelector<HTMLElement>(`#intake ${field}`)?.focus() }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('')
    if (!cleanTown(town)) return stop('Enter the town for your wedding.', '#town')
    if (!state) return stop('Choose a state.', '#state')
    if (!guests) return stop('Enter a guest count. A rough number is fine.', '#guests input')
    if (!picks.length) return stop('Pick at least one thing you need.', 'fieldset input')
    if (!/^\S+@\S+\.\S{2,}$/.test(email.trim())) return stop('Enter the email address for your budget.', '#email')
    setBusy(true)
    try {
      const r = await api<{ id: string; total: number }>('budget', { town, state, guests, budget: money ? Math.round(money) : null, date: date || null, categories: picks, email, marketing: tips })
      track('report_complete'); trackFreeBudget()
      if (!loadDraft()) saveDraft({ ...newDraft({ guests, budgetCents: money ? Math.round(money) * 100 : null }), date })
      setJob(r)
    } catch (x) { setErr((x as ApiError).message) }
    setBusy(false)
  }
  if (job) return <Working id={job.id} total={job.total} email={email.trim()} town={town.trim()} onDone={onDone} />
  return <form id="intake" className="sheet budget" onSubmit={submit} onFocus={begin} noValidate>
    <div className="trio">
      <div className="field"><label htmlFor="town">Wedding town</label><input id="town" autoComplete="address-level2" maxLength={50} value={town} onChange={(e) => { setTown(e.target.value); setErr('') }} /></div>
      <div className="field"><label htmlFor="state">State</label><select id="state" autoComplete="address-level1" value={state} onChange={(e) => { setState(e.target.value); setErr('') }}><option value="">Pick</option>{STATES.map((s) => <option key={s}>{s}</option>)}</select></div>
      <div className="field" id="guests"><NumberField label="Guests" value={guests} onChange={(n) => { setGuests(n); setErr('') }} max={5000} /></div></div>
    <div className="duo"><div className="field"><NumberField label="Total budget (optional)" money value={money} onChange={setMoney} /></div><div className="field"><label htmlFor="wdate">Wedding date (optional)</label><DateInput id="wdate" value={date} onSet={setDate} /></div></div>
    <fieldset><legend>What do you need prices for?</legend><div className="picks">{PICKS.map(([id, label]) => <label key={id} className="tick"><input type="checkbox" checked={picks.includes(id)} onChange={() => { setPicks(picks.includes(id) ? picks.filter((p) => p !== id) : [...picks, id]); setErr('') }} />{label}</label>)}</div></fieldset>
    <div className="field"><label htmlFor="email">Where should we send it?</label><input id="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => { setEmail(e.target.value); setErr('') }} /></div>
    <p className="err" role="alert" style={{ margin: err ? '0 0 12px' : 0 }}>{err}</p>
    {ready && !me.budgetsOpen ? <p className="note">Budgets are not open right now. Please check back soon.</p> : <button id="build" className="btn" style={{ width: '100%' }} disabled={busy}>{busy ? 'Sending…' : CTA}</button>}
    <label className="tick tips"><input type="checkbox" checked={tips} onChange={(e) => setTips(e.target.checked)} />Email me wedding planning tips and offers from Howard Wedding Rentals.</label></form>
}

export default function Cost() {
  const [done, setDone] = useState<Summary | null>(null), form = useSticky('#build', <a className="btn" href="#intake">Get my free budget</a>)
  // Once the estimate is in, the next step stays in view: beside it on a computer, at the bottom on a phone.
  const sticky = done ? <div className="sticky"><a className="btn" href="#buy-budget">Unlock My Personal Wedding Plan</a></div> : form, p = pitch(done)
  return <Shell title="How Much Will My Wedding Cost? Free Local Budget" description="Enter your town and guest count and pick what you need. We check what local wedding vendors post and email you an approximate budget with the vendor list. Free." sticky={sticky}>
    <section className="hero photo fill" style={photo('reception')}><div className={`wrap cols h${done ? ' ready' : ''}`}>{done ? <div className="intro"><p className="eye">Personalized Wedding Budget & Vendor Planner</p><h1>{p.title[0]} <em>{p.title[1]}</em></h1><p className="lede">{p.text}</p><div id="next" className="row"><BuyButton tier="budget" /></div><p className="hint" style={{ marginTop: 14 }}>One payment. No subscription.</p></div> : <div className="intro">
      <p className="eye">Free vendor list and wedding budget</p><h1>What will your <em>wedding cost?</em></h1><p className="lede">Tell us your town and what you need. We email you a free list of vendors near you with the prices they post, and an estimate of your total.</p>
      <div className="row"><a className="btn up" href="#intake">Get my free budget</a><Dialog label="See an example" title="A real example">{(close) => <><Example /><div className="row"><button className="btn" onClick={() => { close(); setTimeout(() => document.querySelector<HTMLInputElement>('#town')?.focus(), 50) }}>Get my free budget</button></div></>}</Dialog></div>
    </div>}<Intake onDone={setDone} /></div></section>
    <section><div className="wrap cols e"><div><h2>Prices from vendors near you</h2><p>We look for up to five vendors for each thing you pick, then read the prices on their own websites. National averages never go into your budget.</p><p>Your email has the budget first, then every vendor we used, with a phone number, website and posted price when we find them.</p></div><div className="sheet"><Example /></div></div></section>
    <section className="band"><div className="wrap cols e"><div><h2>How the numbers work</h2><p>We average the prices vendors post for each thing you need. The low end is $1,000 under that average and the high end is $1,000 over it. The low end never goes below the cheapest price we found.</p><p>It is an approximate budget, not a quote. If nobody nearby posts a price, we say so and leave it out.</p></div><div><h2>Your privacy</h2><p>We use your answers to build your budget and email it. We erase the request after 30 days, or move it into your planner if you buy one. We only send planning tips if you tick the box.</p></div></div></section>
    <Faq items={[['How long does it take?', 'Usually a few minutes. You can close the page once you have asked, and the budget comes by email.'], ['We are not sure about our guest count.', 'Use your best guess. It mostly changes the catering price. You can ask again with a new number.'], ['Can I book at these prices?', 'Ask each vendor first. Many post a starting price, and tax, tips and travel are often extra.'], ['Do vendors pay to be listed?', 'No.'], ['Is this only for Howard Wedding Rentals customers?', 'No. Use it for a wedding in any US state.']]} />
    <Closing bg="bride" title={<>Know the number <em>before you call</em></>} text="Your town and a rough guest count are enough to start."><a className="btn" href="#intake">Get my free budget</a></Closing>
  </Shell>
}
