import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Closing, DateInput, Dialog, Faq, NumberField, photo, Shell, useSticky } from '../ui'
import { clearDraft, loadDraft, newDraft, saveDraft, track } from '../client'
import { CATEGORY_LABEL, type CategoryId, type FeeId, type Inclusion } from '../engine'
import { FeeCheck, GuestCompare } from '../demos'
import type { Draft } from '../draft'

const PICK: CategoryId[] = ['venue', 'catering', 'photography', 'decor', 'music', 'attire']
export default function Cost() {
  const [params] = useSearchParams(); const [angle, setAngle] = useState(''); const go = useNavigate(); const started = useRef(false)
  const [guests, setGuests] = useState<number | null>(null), [noGuests, setNoGuests] = useState(false), [budget, setBudget] = useState<number | null>(null), [noBudget, setNoBudget] = useState(false)
  const [must, setMust] = useState<CategoryId[]>([]), [out, setOut] = useState(''), [date, setDate] = useState(''), [fees, setFees] = useState<Draft['fees']>({}), [err, setErr] = useState(''), [saved, setSaved] = useState<Draft | null>(null)
  useEffect(() => { setAngle(params.get('angle') ?? ''); setSaved(loadDraft()) }, [params])
  const begin = () => { if (!started.current) { started.current = true; track('report_start') } }
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (guests === null && !noGuests) { setErr('Enter a guest count, or tick “We are not sure yet.”'); document.getElementById('intake')?.querySelector('input')?.focus(); return }
    if (budget === null && !noBudget) { setErr('Enter a budget, or tick “We have not set one yet.”'); return }
    const d = newDraft({ guests: noGuests ? null : guests, budgetCents: noBudget ? null : Math.round((budget ?? 0) * 100) })
    d.mustHaves = must; d.fees = { ...fees, ...(out === 'in' ? { rain: 'inapplicable' as Inclusion } : {}) }; d.style = out; d.date = date
    if (d.fees.chairs === 'included') d.categories.rentals.skip = true
    if (d.fees.rain === 'inapplicable') d.categories.weather.skip = true
    saveDraft(d); track('report_complete'); go('/plan/results')
  }
  const sticky = useSticky('#build', <a className="btn" href="#intake">Build my free report</a>)
  const feeBlock = <div className="sheet"><h3>What does the venue price cover?</h3><p>Pick “Not sure” and we add the question to your report.</p><FeeCheck value={fees} onChange={(id: FeeId, v) => { begin(); setFees({ ...fees, [id]: v }) }} /></div>
  const form = <form id="intake" className="sheet" onSubmit={submit} onFocus={begin} noValidate>
    <div className="field"><NumberField label="How many guests?" value={guests} onChange={(n) => { setGuests(n); if (n !== null) setNoGuests(false); setErr('') }} max={5000} />
      <div className="chips">{[50, 100, 150].map((n) => <button type="button" key={n} className="chip" aria-pressed={guests === n} onClick={() => { setGuests(n); setNoGuests(false); setErr('') }}>{n}</button>)}</div>
      <label className="tick"><input type="checkbox" checked={noGuests} onChange={(e) => { setNoGuests(e.target.checked); if (e.target.checked) setGuests(null); setErr('') }} />We are not sure yet</label></div>
    <div className="field"><NumberField label="The most you want to spend" money value={budget} onChange={(n) => { setBudget(n); if (n !== null) setNoBudget(false); setErr('') }} hint="For the whole wedding." />
      <label className="tick"><input type="checkbox" checked={noBudget} onChange={(e) => { setNoBudget(e.target.checked); if (e.target.checked) setBudget(null); setErr('') }} />We have not set one yet</label></div>
    <details><summary>Add your date and what matters most (optional)</summary>
      <div className="field" style={{ marginTop: 8 }}><label htmlFor="date">Wedding date</label><DateInput id="date" value={date} onSet={setDate} /><span className="hint">For the countdown on your dashboard.</span></div>
      <fieldset><legend>Pick up to two things to protect</legend>{PICK.map((id) => <label key={id} className="tick"><input type="checkbox" checked={must.includes(id)} disabled={!must.includes(id) && must.length >= 2} onChange={() => setMust(must.includes(id) ? must.filter((m) => m !== id) : [...must, id])} />{CATEGORY_LABEL[id]}</label>)}</fieldset>
      <div className="field"><label htmlFor="where">Will any of it be outdoors?</label><select id="where" value={out} onChange={(e) => setOut(e.target.value)}><option value="">Not sure</option><option value="out">Yes</option><option value="in">No, all indoors</option></select><span className="hint">This changes the questions we give you, not the prices.</span></div></details>
    <p className="err" role="alert" style={{ marginTop: err ? 16 : 0 }}>{err}</p>
    <button id="build" className="btn" style={{ width: '100%', marginTop: 8 }}>Build my free report</button><p className="hint" style={{ margin: '12px 0 0' }}>No email needed. Your answers stay on this device.</p></form>
  return <Shell title="Free Wedding Budget Report" description="Set your wedding budget, add real prices as they come in, and see what is left. A free two-page report you can edit, download and share. No email needed." sticky={sticky}>
    <section className="hero photo fill" style={photo('reception')}><div className="wrap cols h"><div className="intro">
      <p className="eye">Free wedding budget report</p><h1>Keep your wedding <em>inside your budget</em></h1><p className="lede">Set the most you want to spend. Add each price as a vendor gives it to you, and see what is left before you sign.</p>
      {saved && <p className="note">You have a report saved on this device. <Link to="/plan/results">Open it</Link> or <button className="link" style={{ padding: 0, minHeight: 0 }} onClick={() => { clearDraft(); setSaved(null) }}>clear it</button>.</p>}
      <div className="row"><a className="btn up" href="#intake">Build my free report</a><Dialog label="See an example" title="An example report">{(close) => <><p>A made-up wedding: 120 guests, a $25,000 budget, and $26,200 in costs. That is $1,200 over.</p><GuestCompare /><div className="grid2" style={{ margin: '20px 0' }}><img className="shot" src="/plan/sheet-report.webp" width={935} height={1210} alt="Page one of the example report: projected cost, budget, guest changes and next steps" /><img className="shot" src="/plan/sheet-report2.webp" width={935} height={1210} alt="Page two of the example report: every line, assumptions and questions for the venue" /></div><div className="row"><button className="btn" onClick={() => { close(); setTimeout(() => document.querySelector<HTMLInputElement>('#intake input')?.focus(), 50) }}>Use my numbers</button><a href="/plan/sample-report.pdf" download>Download the example (PDF)</a></div></>}</Dialog></div>
    </div>{angle === 'guests' ? <GuestCompare /> : angle === 'fees' ? feeBlock : form}</div></section>
    {(angle === 'guests' || angle === 'fees') && <section><div className="wrap cols h"><div><h2>Now add your own numbers</h2><p>{angle === 'fees' ? 'Your answers above go into the report, along with every question still worth asking.' : 'Add a price per guest and your report shows 20 guests more and 20 fewer, side by side.'}</p></div>{form}</div></section>}
    <section><div className="wrap cols e"><div><h2>A report you can both read</h2><p>Page one has your budget, what your prices add up to, and what to get a price for next. Page two has every line and the questions to ask before a deposit.</p><p>Download it, print it, or have it emailed. Change it whenever a real quote comes in.</p><p><a href="/plan/sample-report.pdf" download>Download the example (PDF)</a></p></div><img className="shot" src="/plan/sheet-report.webp" width={935} height={1210} loading="lazy" alt="The first page of an example budget report with made-up numbers" /></div></section>
    <section className="band"><div className="wrap cols e"><div><h2>How the numbers work</h2><p>Every amount in your report is one you typed in. We do not have local price data we can stand behind, so we leave a line blank until you have a real price.</p><p>Type in a quote and the total, the cost per guest and what is left all update. If a caterer has a minimum, add it, and the math follows.</p></div><div><h2>Your privacy</h2><p>The report is made on your device. We never see your budget or guest count unless you ask us to email the report. Then we use it to make the PDF and erase it after it sends.</p></div></div></section>
    <Faq items={[['We just got engaged. Is it too early?', 'No. Tick “not sure” and we use a placeholder. The report marks it, and you can change it in one tap.'], ['Will it tell me what vendors charge?', 'No. Prices vary too much for us to guess. It gives you the questions to ask, then adds up the real prices as they arrive.'], ['Do I need an account?', 'No. There is no account and no email needed to download.'], ['Is this only for Howard Wedding Rentals customers?', 'No. Use it for a wedding anywhere.']]} />
    <Closing bg="bride" title={<>Start with <em>one number</em></>} text="Your budget is enough to begin. Add real prices as they come in."><a className="btn" href="#intake">Build my free report</a></Closing>
  </Shell>
}
