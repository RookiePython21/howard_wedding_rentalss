import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { BuyButton, Dialog, DateInput, NumberField, Shell, usePlan } from '../ui'
import { api, ApiError, clearDraft, download, loadDraft, saveDraft, track, variant } from '../client'
import { assumptions, draftToPlan, parseDraft, pasteRows, snapshot, unpriced, type CategoryEntry, type Draft } from '../draft'
import { calculate, CATEGORIES, CATEGORY_LABEL, feeQuestions, guestScenarios, quoteRequest, type CategoryId } from '../engine'
import { usd } from '../catalog'
import { FeeCheck, VenueCompare } from '../demos'
import { Dashboard, STAGE_LABEL, stageOf, whole } from '../dashboard'

function EmailForm({ draft }: { draft: Draft }) {
  const { me } = usePlan(); const [email, setEmail] = useState(''), [ok, setOk] = useState(false), [state, setState] = useState<'idle' | 'busy' | 'sent' | 'retrying'>('idle'), [err, setErr] = useState('')
  if (!me.mailEnabled) return <p className="note">Email is not switched on yet. Download the report instead. It is the same file.</p>
  const send = async (e: React.FormEvent) => { e.preventDefault(); setErr(''); setState('busy'); try { setState((await api<{ status: 'sent' | 'retrying' }>('report-email', { email, marketing: ok, draft: { ...draft, date: '' } })).status) } catch (x) { setErr((x as ApiError).message); setState('idle') } }
  if (state === 'sent' || state === 'retrying') return <p role="status"><strong>{state === 'sent' ? 'Sent. Check your inbox, and your spam folder.' : 'It did not go through yet. We will keep trying. You can also download it now.'}</strong></p>
  return <form onSubmit={send}><label htmlFor="em">Email address</label><input id="em" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /><label className="tick"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />Email me wedding planning tips and offers from Howard Wedding Rentals. (Optional)</label><p className="hint">We use your address to send this report. <Link to="/privacy">Privacy</Link></p><p className="err" role="alert">{err}</p><button className="btn" disabled={state === 'busy'}>{state === 'busy' ? 'Sending…' : 'Send my report'}</button></form>
}

function LineRow({ d, id, amount, open, setOpen, set }: { d: Draft; id: CategoryId; amount: number | null; open: boolean; setOpen: (v: boolean) => void; set: (c: Partial<CategoryEntry>) => void }) {
  const c = d.categories[id], stage = stageOf(d, id)
  return <div className={`line${open ? ' open' : ''}`} id={`line-${id}`}><div><strong>{CATEGORY_LABEL[id]}</strong><span className={`stage ${c.skip ? 'none' : stage}`}>{c.skip ? 'Not needed' : STAGE_LABEL[stage]}{d.mustHaves.includes(id) ? ', must-have' : ''}</span></div>
    <div className="amt"><strong>{c.skip ? '–' : amount === null ? '–' : whole(amount)}</strong><button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Done' : !c.skip && amount === null ? 'Add' : 'Change'}<span className="sr"> {CATEGORY_LABEL[id]}</span></button></div>
    {open && <div className="edit"><div className="grid2"><NumberField label="Real quote" money value={c.quoteCents === null ? null : c.quoteCents / 100} onChange={(n) => set({ quoteCents: n === null ? null : Math.round(n * 100), skip: false })} hint="What the vendor told you." />
      <div><label htmlFor={`b-${id}`}>That price is</label><select id={`b-${id}`} value={c.basis} onChange={(e) => set({ basis: e.target.value as CategoryEntry['basis'] })}><option value="total">For everything</option><option value="per_person">Per guest</option></select></div>
      <NumberField label="Minimum charge, if any" money value={c.minimumCents === null ? null : c.minimumCents / 100} onChange={(n) => set({ minimumCents: n === null ? null : Math.round(n * 100) })} /><NumberField label="Or the most you would pay" hint="Counts until a quote is in." money value={c.targetCents === null ? null : c.targetCents / 100} onChange={(n) => set({ targetCents: n === null ? null : Math.round(n * 100) })} /></div>
      {c.quoteCents !== null && c.basis === 'per_person' && <p className="hint" style={{ marginTop: 12 }}>{d.guests} guests × {usd(c.quoteCents)} = {usd(d.guests * c.quoteCents)}{c.minimumCents && c.minimumCents > d.guests * c.quoteCents ? `, raised to the ${usd(c.minimumCents)} minimum` : ''}. Before tax and fees.</p>}
      <label className="tick"><input type="checkbox" checked={c.booked} onChange={(e) => set({ booked: e.target.checked })} />Booked</label><label className="tick"><input type="checkbox" checked={c.skip} onChange={(e) => set({ skip: e.target.checked })} />We do not need this</label></div>}</div>
}

function Report({ first, onClear }: { first: Draft; onClear: () => void }) {
  const { me } = usePlan(); const [d, setD] = useState(first), [past, setPast] = useState<Draft[]>([]), [all, setAll] = useState(false), [open, setOpen] = useState<CategoryId | null>(null), [msg, setMsg] = useState('')
  const change = (n: Draft) => { if (!parseDraft(n)) return; setPast([...past.slice(-19), d]); setD(n); saveDraft(n) }
  const plan = useMemo(() => draftToPlan(d), [d]), r = useMemo(() => calculate(plan), [plan]), s = useMemo(() => guestScenarios(plan), [plan]), gap = r.gapCents ?? 0
  // Priced lines first, biggest on top. Then what still needs a price, must-haves first.
  const next = unpriced(d), rank = (id: CategoryId) => { const i = next.indexOf(id); return i < 0 ? 99 : i }
  const rows = CATEGORIES.map(([id], i) => ({ id, amount: r.lines[i].amount?.base ?? null })).sort((a, b) => (b.amount ?? -1) - (a.amount ?? -1) || rank(a.id) - rank(b.id)); const shown = all ? rows : rows.slice(0, 6)
  // A block on the map opens its line below.
  const jump = useRef<string | null>(null)
  const pick = (id: CategoryId | null) => { setAll(true); setOpen(id); jump.current = id ? `line-${id}` : 'lines' }
  useEffect(() => { if (!jump.current) return; const n = document.getElementById(jump.current); jump.current = null; n?.scrollIntoView({ block: 'center' }); (n?.querySelector<HTMLElement>('.edit input') ?? n)?.focus({ preventScroll: true }) })
  const q = feeQuestions(d.fees); const pct = (label: string, k: 'serviceBps' | 'taxBps' | 'contingencyBps', hint: string) => <NumberField label={label} value={d[k] / 100} max={100} hint={hint} onChange={(n) => change({ ...d, [k]: Math.round((n ?? 0) * 100) })} />
  const pdf = async () => { const { buildReportPdf } = await import('../report'); download('Wedding-Budget-Report.pdf', buildReportPdf(d) as BlobPart, 'application/pdf'); track('report_download'); setMsg('Downloaded.') }
  const planner = variant('result_offer') === 'planner'
  return <>
    <section className="hero dash"><div className="wrap">
      <div className="dtop"><h1>Your wedding at a glance</h1><div className="row noprint"><button className="btn" onClick={pdf}>Download my report</button><Dialog label="Email my report" title="Email my report">{() => <EmailForm draft={d} />}</Dialog><button className="link" onClick={() => window.print()}>Print</button></div></div>
      <Dashboard d={d} r={r} scenarios={s} change={change} onPick={pick} />
      <p role="status" className="hint" style={{ margin: 0 }}>{msg}</p>
      <details className="assume"><summary>Every amount is one you typed in. See what is not counted yet</summary><ul className="plain">{assumptions(d).map((a) => <li key={a}>{a}</li>)}</ul>{gap > 0 && <p>To close the gap, change a line that is not a must-have, or try a smaller guest list. We never cut anything for you.</p>}</details>
    </div></section>
    <section className="tune"><div className="wrap"><h2>Fine-tune your numbers</h2><div className="tunes"><div className="stack">
      <div className="card" id="lines" tabIndex={-1}><h3>{all ? 'Every line' : r.total.base ? 'Your biggest lines' : 'Start with these'}</h3>{shown.map((x) => <LineRow key={x.id} d={d} id={x.id} amount={x.amount} open={open === x.id} setOpen={(v) => setOpen(v ? x.id : null)} set={(c) => change({ ...d, categories: { ...d.categories, [x.id]: { ...d.categories[x.id], ...c } } })} />)}
        <button className="link" onClick={() => setAll(!all)}>{all ? 'Show fewer lines' : 'Show every line'}</button>
        <details><summary>Fees, tax and a cushion</summary><div className="grid2" style={{ marginTop: 8 }}>{pct('Service charge %', 'serviceBps', 'On catering and beverages.')}{pct('Cushion %', 'contingencyBps', 'Extra room for surprises.')}{pct('Sales tax %', 'taxBps', 'Only on what you tick below.')}</div><fieldset style={{ marginTop: 16 }}><legend>A vendor told us this is taxed</legend>{CATEGORIES.filter(([id]) => !d.categories[id].skip).map(([id, l]) => <label key={id} className="tick"><input type="checkbox" checked={d.taxable.includes(id)} onChange={() => change({ ...d, taxable: d.taxable.includes(id) ? d.taxable.filter((t) => t !== id) : [...d.taxable, id] })} />{l}</label>)}</fieldset></details></div>
        <div className="card noprint"><h3>The basics</h3><div className="grid2"><NumberField label="Guests" value={d.guests} max={5000} onChange={(n) => n !== null && change({ ...d, guests: n, guestsAssumed: false })} /><NumberField label="Budget" money value={d.budgetCents / 100} onChange={(n) => n !== null && change({ ...d, budgetCents: Math.round(n * 100), budgetAssumed: false })} /><div><label htmlFor="date">Wedding date</label><DateInput id="date" value={d.date} onSet={(date) => change({ ...d, date })} /></div></div>
          <p className="hint" style={{ margin: '12px 0 0' }}>A new budget never changes your prices. {s.every((x) => !x.changed.length) ? 'Add a price per guest, such as catering, to see what a different guest list costs.' : `Only per-guest prices move with the guest list: ${[...new Set(s.flatMap((x) => x.changed.map((c) => CATEGORY_LABEL[c.id as CategoryId])))].join(', ')}.`}</p>
          <div className="row"><button className="link" disabled={!past.length} onClick={() => { const p = past.at(-1)!; setPast(past.slice(0, -1)); setD(p); saveDraft(p) }}>{past.length ? 'Undo' : 'Nothing to undo'}</button>{past.length > 0 && <button className="link" onClick={() => { change(first) }}>Back to where I started</button>}</div></div></div>
      <div className="card" id="fees"><h3>Fees people miss</h3><FeeCheck value={d.fees} onChange={(id, v) => change({ ...d, fees: { ...d.fees, [id]: v } })} /><h3>A message you can send</h3><p className="note" style={{ margin: 0 }}>{quoteRequest(d.guests)}</p></div>
    </div></div></section>
    <section className="band noprint"><div className="wrap cols h"><div><h2>{q.length ? 'Your next question' : 'Got a quote in hand?'}</h2><p className="lede">{q[0]?.question ?? 'Put your vendors side by side before you sign.'}</p>
      <p>{planner ? 'The planner keeps quotes, payments, RSVPs and the day in one workbook. The venue kit is included.' : 'The Budget & Vendor Planner compares every vendor on the full cost, tracks deposits and shows ways to save. It opens with the vendors from your free budget.'}</p><BuyButtonOnDark tier={planner ? 'planner' : 'budget'} /><p style={{ marginTop: 16 }}><Link to={planner ? '/plan/venues' : '/plan/planner'} style={{ color: '#fff' }}>{planner ? 'Or start with the $9 kit' : 'Or see the full workbook'}</Link></p></div><VenueCompare /></div></section>
    <section className="noprint"><div className="wrap" style={{ maxWidth: 820 }}><h2>Take your numbers with you</h2><p>These help if you use the workbooks later. They hold amounts only, no names.</p><div className="row"><button className="btn alt" onClick={() => { download('Wedding-Report-Numbers.json', JSON.stringify(snapshot(d)), 'application/json'); setMsg('Downloaded.') }}>Download the numbers file</button><button className="btn alt" onClick={() => navigator.clipboard.writeText(pasteRows(d)).then(() => setMsg('Copied. Paste into cell C6 of the Plan tab.'), () => setMsg('Your browser blocked copying. Use the numbers file.'))}>Copy rows for the workbook</button><button className="link" onClick={() => { if (window.confirm('Clear this report from this device?')) { clearDraft(); onClear() } }}>Clear my report</button></div><p role="status">{msg}</p>{me.tier && <p><Link to="/plan/order">Open my files</Link></p>}</div></section>
  </>
}
const BuyButtonOnDark = ({ tier }: { tier: 'budget' | 'planner' }) => <div style={{ background: '#fdfcf8', color: '#2c1f0e', borderRadius: 4, padding: 20, display: 'inline-block', maxWidth: '100%' }}><BuyButton tier={tier} /><p className="hint" style={{ margin: '10px 0 0' }}>One payment. No subscription. <Link to={tier === 'budget' ? '/plan/budget-planner' : '/plan/planner'}>See what is inside</Link></p></div>

export default function Results() {
  const [d, setD] = useState<Draft | null | undefined>(undefined); useEffect(() => setD(loadDraft()), [])
  return <Shell title="Your Wedding Dashboard" description="Your private wedding budget dashboard." noindex>{d ? <Report first={d} onClear={() => setD(null)} /> : <section className="hero"><div className="wrap"><h1>Your wedding at a glance</h1>{d === null && <><p className="lede">There is no report saved on this device. Reports stay on the device where you made them.</p><Link className="btn" to="/plan/cost">Build my free report</Link></>}</div></section>}</Shell>
}
