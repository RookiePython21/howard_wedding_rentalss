// Order confirmation and purchase recovery. Both are noindex and never cached.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { BuyButton, Dialog, photo, Shell, Shot, usePlan } from '../ui'
import { api, ApiError, hiddenOffer, hideOffer, variant, type FileRow, type OrderInfo } from '../client'
import { signInToken } from '../PlanEntry'
import { creditLine, hasPlan, nextTier, TIERS, usd, type Tier } from '../catalog'
import { trackPlanPurchase } from '../../services/analytics'

function Files() {
  const [rows, setRows] = useState<FileRow[] | null>(null), [err, setErr] = useState('')
  const load = useCallback(() => api<{ files: FileRow[] }>('files').then((r) => { setRows(r.files); setErr('') }).catch((e: ApiError) => setErr(e.message)), [])
  useEffect(() => { void load(); const t = setInterval(load, 8 * 60_000); const v = () => { if (!document.hidden) void load() }; document.addEventListener('visibilitychange', v); return () => { clearInterval(t); document.removeEventListener('visibilitychange', v) } }, [load]) // links last ten minutes
  if (err) return <p className="err" role="alert">{err} <button className="link" onClick={load}>Try again</button></p>
  if (!rows) return <p role="status">Getting your files…</p>
  const order: Tier[] = ['complete', 'planner', 'venue']
  return <>{order.filter((t) => rows.some((r) => r.tier === t)).map((t) => <div key={t} style={{ marginBottom: 32 }}><h3>{TIERS[t].name}</h3><ul className="plain">{rows.filter((r) => r.tier === t).map((f) => <li key={f.id} className="row" style={{ justifyContent: 'space-between' }}><span><strong>{f.label}</strong><br /><span className="hint">{f.name}, {f.size < 1048576 ? `${Math.max(1, Math.round(f.size / 1024))} KB` : `${(f.size / 1048576).toFixed(1)} MB`}</span></span><a className="btn alt" href={f.url}>Download<span className="sr"> {f.name}</span></a></li>)}</ul></div>)}</>
}
const START: Record<Tier, [string, string][]> = {
  venue: [['Save a clean copy', 'Keep the blank Venue-Kit.xlsx safe and work in a copy.'], ['Bring your report', 'Open Companion-Kit.html and choose the numbers file from your free report.'], ['Add two quotes', 'Use the Venues tab. Mark what is included.']],
  budget: [['See your wedding', 'We suggest a local vendor for each thing, with their price and phone number. Swap any you don’t love.'], ['Send the emails', 'Copy the one under each vendor. It asks if they are free and gives them your limit.'], ['Check back for lower prices', 'We are searching again. New vendors show up in your plan in a few minutes.']],
  planner: [['Read Quickstart.pdf', 'It is three pages, mostly pictures.'], ['Bring your kit', 'If you have filled in a venue kit, open Companion-Planner.html first.'], ['Open the Today tab', 'It tells you what is next.']],
  website: [['Set up your website', 'Your names, the date and a design. It takes a few minutes.'], ['Add your guest list', 'Paste it in, one household on each line.'], ['Check it, then publish', 'Nobody can see it until you do.']],
  complete: [['Bring your planner', 'Open Handoff-Packets.html and choose the workbook you already filled in.'], ['Name your helpers', 'Use the Helpers tab. Say whose phone number may be shared.'], ['Make the briefs', 'Go back to Handoff-Packets.html, check each one, and download it.']],
}
const NEW: Record<Exclude<Tier, 'venue'>, [string, string, number, number, string[]]> = { website: ['Let your guest list fill itself in', 'my-plan.webp', 1484, 1099, ['Your own wedding website, live when you say so', 'RSVPs, meals and allergies in one list', 'A text invitation for each household', 'See what each reply does to your budget']], budget: ['Get your whole wedding built to your number', 'my-plan.webp', 1484, 1099, ['Local vendors to choose from for each thing you need', 'Their price, phone number and website', 'Backups, and a second search for lower prices', 'An email to each vendor, already written']], planner: ['See your whole wedding in one place', 'today.webp', 1546, 1491, ['Payments and what is left to pay', 'RSVPs, meals and a seating file', 'Tasks that move with your date', 'Your venue quotes, carried over for you']], complete: ['Hand off the day', 'packout.webp', 1600, 230, ['A private brief for each helper', 'A rain plan that updates every page', 'A list of what goes home with whom']] }
function Upgrade() {
  const { me } = usePlan(); const next = nextTier(me.tier, me.forSale); const [hide, setHide] = useState(false)
  if (!me.tier || !next || next === 'venue' || hide || hiddenOffer(next)) return null
  const [title, img, w, h, points] = NEW[next]; const q = me.quotes[next]; const list = <ul className="plain">{points.map((p) => <li key={p}>{p}</li>)}</ul>
  const price = <><p><strong>{creditLine(q)}</strong></p><BuyButton tier={next} /></>
  return <section><div className="wrap cols e"><div><h2>{title}</h2><p>What this adds to what you have:</p>{list}</div><div className="sheet"><h3>{TIERS[next].name}</h3>{variant('upgrade_style') === 'inline' ? price : <p>{creditLine(q)}</p>}<div className="row" style={{ marginTop: 12 }}><Dialog label="See what changes" title={title}>{() => <>{list}<Shot src={img} w={w} h={h} alt={`${TIERS[next].name} example`} />{price}</>}</Dialog><button className="link" onClick={() => { hideOffer(next); setHide(true) }}>No thanks</button></div><p style={{ marginTop: 10 }}><Link to={TIERS[next].route}>Read more first</Link></p></div></div></section>
}
const Help = ({ order }: { order?: string }) => { const { me } = usePlan(); return <Dialog label="Need help?" title="Trouble with your files?" variantClass="link">{() => <><ul className="plain"><li>A link expired? Reload this page for a fresh one.</li><li>On a phone? PDFs open right away. Send the workbooks to a computer with Excel.</li><li>No email? Check spam, then ask for a new sign-in link.</li><li>Paid with a different address? Try that one too.</li></ul><p>Still stuck? Write to <a href={`mailto:${me.supportEmail}`}>{me.supportEmail}</a>.{order && <> Tell us this order number: <strong style={{ overflowWrap: 'anywhere' }}>{order}</strong></>}</p></>}</Dialog> }

function OrderBody() {
  const [p] = useSearchParams(); const id = p.get('order'); const { me, ready, refresh } = usePlan(); const [o, setO] = useState<OrderInfo | null>(null), [err, setErr] = useState<ApiError | null>(null), [late, setLate] = useState(false), [run, setRun] = useState(0); const paid = useRef(false)
  useEffect(() => {
    if (!id) return; let stop = false, n = 0; let timer = 0; setLate(false)
    const poll = async () => {
      try { const r = await api<OrderInfo>(`order?order=${encodeURIComponent(id)}`); if (stop) return; setO(r); setErr(null); if (r.purchase) trackPlanPurchase(r.purchase); if (r.status === 'paid' && !paid.current) { paid.current = true; await refresh() } if (!['creating', 'open', 'processing'].includes(r.status)) return } catch (e) { if (stop) return; setErr(e as ApiError); if ((e as ApiError).status === 404) return }
      if (++n < 16) timer = window.setTimeout(poll, n < 8 ? 2000 : 6000); else setLate(true)
    }
    void poll(); return () => { stop = true; clearTimeout(timer) }
  }, [id, refresh, run])
  const good = o ? ['paid', 'partially_refunded', 'disputed'].includes(o.status) : !id && !!me.tier
  if (good && me.tier) return <><section className="photo slim" style={photo('reception')}><div className="wrap"><h1>{me.tier === 'website' ? 'Your wedding website is' : me.tier === 'budget' ? 'Your wedding plan is' : 'Your files are'} <em>ready</em></h1>{o && <p className="lede">Thank you. You paid {usd(o.paidCents)} for the {TIERS[o.tier].name}{o.taxCents ? `, including ${usd(o.taxCents)} tax` : ''}. {me.mailEnabled ? 'A receipt is on its way by email.' : ''}</p>}</div></section><section className="hero"><div className="wrap cols h"><div>{hasPlan(me.tier) && <div className="sheet" style={{ marginBottom: 32 }}><h2 style={{ fontSize: 26 }}>{me.tier === 'website' ? 'Set up your website' : 'Your wedding, built to your budget'}</h2><p>{me.tier === 'website' ? 'Your names, the date and a design are enough to start. Your budget planner is in the same place.' : 'It opens in your browser and saves as you go. If we’re still checking prices, your vendors show up there in a few minutes.'}</p><Link id="open-plan" className="btn" to={me.tier === 'website' ? '/plan/my-plan#website' : '/plan/my-plan'}>{me.tier === 'website' ? 'Set up our website' : 'Open my wedding plan'}</Link></div>}<Files /></div><div><div className="sheet"><h3>Start here</h3><ol style={{ paddingLeft: 20 }}>{START[me.tier].map(([a, b]) => <li key={a} style={{ marginBottom: 12 }}><strong>{a}.</strong> {b}</li>)}</ol></div><p style={{ marginTop: 20 }}>On another device? <Link to="/plan/access">Sign in by email</Link></p><Help order={o?.order} /></div></div></section><Upgrade /></>
  const text = err ? err.message : o?.status === 'processing' ? 'Your payment is still being confirmed by your bank. This can take a few days for some methods. Your files unlock as soon as it clears.' : o?.status === 'failed' ? 'The payment did not go through. You were not charged.' : o?.status === 'expired' ? 'This checkout closed before payment. You were not charged.' : o?.status === 'refunded' ? 'This order was refunded, so its files are closed.' : o?.status === 'review' ? 'We are checking this payment by hand. Please contact us with the order number.' : late ? 'We have not seen the payment yet. If you paid, it can take a little longer.' : id || !ready ? 'Checking your payment…' : 'There are no purchases in this browser.'
  return <section className="hero"><div className="wrap" style={{ maxWidth: 820 }}><h1>{o?.status === 'failed' || o?.status === 'expired' ? 'Checkout did not finish' : 'Your order'}</h1><p className="lede" role="status">{text}</p><div className="row">{(late || err?.status === 0) && <button className="btn" onClick={() => setRun(run + 1)}>Check again</button>}{o && ['failed', 'expired'].includes(o.status) && <Link className="btn" to={TIERS[o.tier].route}>Try again</Link>}{(!id && ready || err) && <Link className="btn alt" to="/plan/access">Find my purchases</Link>}</div><Help order={o?.order ?? id ?? undefined} /></div></section>
}
export const Order = () => <Shell title="Your Files" description="Your planning files." noindex><OrderBody /></Shell>

function AccessBody() {
  const { me, refresh } = usePlan(); const [p] = useSearchParams(); const go = useNavigate(); const [email, setEmail] = useState(''), [msg, setMsg] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false); const used = useRef(false)
  useEffect(() => {
    const token = signInToken(); if (!token || used.current) return; used.current = true
    setBusy(true)
    api<{ next: string }>('exchange', { token }).then(async (r) => { await refresh(); if (r.next !== '/plan/access') go(r.next, { replace: true }); else setMsg('You are signed in on this device.') }).catch((e: ApiError) => setErr(e.message)).finally(() => setBusy(false))
  }, [go, refresh])
  const send = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); setMsg(''); try { setMsg((await api<{ message: string }>('restore', { email, next: p.get('next') })).message) } catch (x) { setErr((x as ApiError).message) } setBusy(false) }
  return <section className="hero photo" style={photo('barn')}><div className="wrap cols h"><div className="intro"><h1>Find my <em>purchases</em></h1><p className="lede">Enter the email you used at checkout. We send a link that works once, for 30 minutes.</p>
    <form className="sheet" onSubmit={send}><label htmlFor="re">Email address</label><input id="re" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} style={{ marginBottom: 16 }} /><button className="btn" disabled={busy}>{busy ? 'One moment…' : 'Send my link'}</button></form>
    <p role="status" style={{ marginTop: 16 }}><strong>{msg}</strong></p><p role="alert" className="err">{err}</p>{!me.mailEnabled && msg && <p className="note">Email is not switched on in this shop yet, so the link will not arrive. Write to {me.supportEmail}.</p>}<Help /></div>
    {me.tier ? <div className="sheet"><h3>On this device</h3><Files />{nextTier(me.tier, me.forSale) && <p>Upgrade balance: {creditLine(me.quotes[nextTier(me.tier, me.forSale)!])}. <Link to={TIERS[nextTier(me.tier, me.forSale)!].route}>See what it adds</Link></p>}</div> : <div className="sheet"><h3>Same browser you bought with?</h3><p>Your files may already be open.</p><Link to="/plan/order">Open my files</Link></div>}</div></section>
}
export const Access = () => <Shell title="Find My Purchases" description="Get back to your planning files." noindex><AccessBody /></Shell>
