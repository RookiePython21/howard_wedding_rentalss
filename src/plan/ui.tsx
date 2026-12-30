import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { SEO } from '../components/SEO'
import { buyLabel, creditLine, hasPlan, includedTiers, quoteFor, TIERS, TIER_ORDER, usd, WEBSITE_REFUND, type Tier } from './catalog'
import { GETS } from './gets'
import { trackPlanCheckout } from '../services/analytics'
import { api, ApiError, attribution, checkoutKey, prerendering, searchProof, track, type Me } from './client'
import './plan.css'

/** Until the server answers. Change this when the products on sale change. */
const ON_SALE: Tier[] = ['budget', 'website']
const DEFAULT: Me = { forSale: ON_SALE, tier: null, checkoutEnabled: false, testMode: false, mailEnabled: false, budgetsOpen: true, refundTerms: null, taxEnabled: false, verifiedEmail: false, supportEmail: 'contact@howardweddingrentals.com', quotes: Object.fromEntries(TIER_ORDER.map((t) => [t, quoteFor(t, null)])) as Me['quotes'] }
const Ctx = createContext<{ me: Me; ready: boolean; failed: boolean; refresh: () => Promise<void> }>({ me: DEFAULT, ready: false, failed: false, refresh: async () => undefined })
export const usePlan = () => useContext(Ctx)

export function Shell({ title, description, noindex, sticky, children }: { title: string; description: string; noindex?: boolean; sticky?: ReactNode; children: ReactNode }) {
  const [me, setMe] = useState(DEFAULT); const [ready, setReady] = useState(false); const [failed, setFailed] = useState(false)
  const refresh = useCallback(() => api<Me>('me').then((m) => { setMe(m); setFailed(false) }).catch((e: ApiError) => setFailed(e.code !== 'not_configured')).finally(() => setReady(true)), [])
  const { pathname } = useLocation()
  useEffect(() => { if (prerendering()) return; attribution(); void refresh() }, [refresh])
  useEffect(() => { window.scrollTo(0, 0); track('landing_view') }, [pathname])
  // A restored tab may hold an old price or an old purchase.
  useEffect(() => { const f = (e: PageTransitionEvent) => { if (e.persisted) void refresh() }; window.addEventListener('pageshow', f); return () => window.removeEventListener('pageshow', f) }, [refresh])
  const off = import.meta.env.VITE_PLAN_SHOP !== 'on'
  return (
    <Ctx.Provider value={{ me, ready, failed, refresh }}>
      <SEO title={title} description={description} noindex={noindex || off} />
      <div className={`plan${sticky ? ' has-sticky' : ''}`}>
        {ready && me.testMode && <div className="test">Test shop. No real charges.</div>}
        <header className="top"><div className="wrap">
          <Link to="/" className="mark" aria-label="Howard Wedding Rentals home"><img src="/plan/logo.webp" width={420} height={156} alt="" /></Link>
          <nav aria-label="Planning tools"><ul>
            <li><NavLink to="/plan/cost">Free budget</NavLink></li><li><NavLink to={hasPlan(me.tier) ? '/plan/my-plan' : '/plan/budget-planner'}>{hasPlan(me.tier) ? 'My plan' : 'Wedding plan'}</NavLink></li>{me.tier !== 'website' && me.forSale.includes('website') && <li><NavLink to="/plan/website">Wedding website</NavLink></li>}{([['venue', '/plan/venues', 'Venue kit'], ['planner', '/plan/planner', 'Workbook'], ['complete', '/plan/handoff', 'Handoff pack']] as const).filter(([t]) => me.forSale.includes(t)).map(([t, to, l]) => <li key={t}><NavLink to={to}>{l}</NavLink></li>)}<li><NavLink to="/plan/access">My files</NavLink></li>
          </ul></nav>
        </div></header>
        <main>{children}</main>
        <footer className="end"><div className="wrap">
          <div className="fcols">
            <div><h2>Howard Wedding Rentals</h2><p>Planning tools from the same team that rents church pews for weddings. Use them for a wedding anywhere. You do not need to rent anything from us.</p></div>
            <div><h2>Planning tools</h2><ul><li><Link to="/plan/cost">Free wedding budget</Link></li>{me.forSale.includes('website') && <li><Link to="/plan/website">Wedding website and guest list</Link></li>}<li><Link to="/seating-chart-tool">Free seating chart tool</Link></li><li><Link to="/plan/access">Find my purchases</Link></li></ul></div>
            <div><h2>Contact us</h2><ul><li><a href={`mailto:${me.supportEmail}`}>Get help by email</a></li><li><Link to="/privacy">Privacy</Link></li><li><Link to="/terms-of-service">Terms</Link></li></ul></div>
          </div><p className="fend">© {new Date().getFullYear()} Howard Wedding Rentals</p>
        </div></footer>
        {sticky}
      </div>
    </Ctx.Provider>
  )
}

export function BuyButton({ tier, alt, say }: { tier: Tier; alt?: boolean; /** Words for the button in place of the usual ones. The price is added. */ say?: string }) {
  const { me, ready, failed, refresh } = usePlan(); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''), [first, setFirst] = useState(false); const go = useNavigate(); const q = me.quotes[tier]
  const { pathname } = useLocation()
  const [early, setEarly] = useState(false) // tapped before the price loaded: carry on once it has, unless a credit changed it
  useEffect(() => { if (!early || !ready) return; setEarly(false); if (me.checkoutEnabled && !failed && !q.owned && !q.prior) void buy() }, [early, ready]) // eslint-disable-line react-hooks/exhaustive-deps
  if (q.owned) return <Link className={`btn${alt ? ' alt' : ''}`} to={tier === 'website' ? '/plan/my-plan#website' : tier === 'budget' ? '/plan/my-plan' : '/plan/order'}>{buyLabel(q)}</Link>
  if (ready && failed) return <p className="note">We could not load your price. <button className="link" style={{ padding: 0, minHeight: 0 }} onClick={() => void refresh()}>Try again</button></p>
  if (ready && !me.forSale.includes(tier)) return <p className="note">This is not on sale right now. <Link to="/plan/budget-planner">See the $27 wedding plan</Link></p>
  if (ready && !me.checkoutEnabled) return <p className="note"><strong>Not on sale yet.</strong> The free budget is open now. <Link to="/plan/cost">Get your free budget</Link></p>
  return <div><button className={`btn${alt ? ' alt' : ''}`} disabled={busy || early || prerendering()} onClick={() => (ready ? void buy() : setEarly(true))}>{busy || early ? 'Opening checkout…' : say ? `${say} · ${usd(q.dueCents)}` : buyLabel(q)}</button><p role="alert" className="err" style={{ margin: err ? '10px 0 0' : 0 }}>{err}{first && <> <a href="/plan/cost">Run the free check</a></>}</p></div>
  async function buy() {
    setBusy(true); setErr(''); setFirst(false); if (q.prior) track('upgrade_click', tier)
    const send = (fresh: boolean) => api<{ url: string }>('checkout', { tier, expectedCents: q.dueCents, idempotencyKey: checkoutKey(tier, q.dueCents, fresh), returnPath: pathname, attribution: attribution(), search: searchProof() })
    try {
      const r = await send(false).catch((e) => { if (e instanceof ApiError && e.code === 'key_reused') return send(true); throw e })
      if (r.url.startsWith('/')) { checkoutKey(tier, q.dueCents, true); go(r.url) } else { if (!me.testMode) trackPlanCheckout(tier, q.dueCents); window.location.assign(r.url) }
      return
    } catch (e) { const x = e as ApiError; if (x.code === 'payment_pending') { go(`/plan/order?order=${x.data.order}`); return } if (x.code === 'price_changed' || x.code === 'already_owned') await refresh(); setFirst(x.code === 'search_first'); setErr(x.message) }
    setBusy(false)
  }
}

/** Everything a buyer should know before paying. */
export function PurchaseBox({ tier, children, action }: { tier: Tier; children?: ReactNode; /** Shown in place of the buy button. */ action?: ReactNode }) {
  const { me } = usePlan(); const q = me.quotes[tier], t = TIERS[tier], refund = tier === 'website' ? WEBSITE_REFUND : me.refundTerms; const { pathname } = useLocation()
  const seen = useRef<HTMLDivElement>(null)
  useEffect(() => { const n = seen.current; if (!n || !('IntersectionObserver' in window)) return; const o = new IntersectionObserver((e) => { if (e[0].isIntersecting) { track('offer_view', tier); o.disconnect() } }); o.observe(n); return () => o.disconnect() }, [tier])
  return (
    <div className="sheet" ref={seen} id={`buy-${tier}`}>
      <h3>{t.name}</h3><p>{t.summary}</p>
      <span className="big">{usd(q.owned ? q.totalCents : q.dueCents)}</span>
      <p>{q.owned ? 'You own this.' : q.prior ? creditLine(q) : `One payment${me.taxEnabled ? ', plus sales tax where it applies' : ''}. No subscription.`}</p>
      {tier === 'budget' && <ul className="gets">{GETS.map(([x]) => <li key={x}>{x}</li>)}</ul>}{children}
      {action ?? <BuyButton tier={tier} />}
      {!q.owned && refund && <p className="promise">{refund}</p>}
      {!q.owned && !q.prior && <p style={{ marginTop: 14 }}>Bought before? <Link to={`/plan/access?next=${pathname}`}>Restore access</Link> and we take off what you paid.</p>}
      <details><summary>What you get, and in what format</summary><ul className="plain">{t.formats.map((f) => <li key={f}>{f}</li>)}</ul></details>
      <details><summary>Before you buy</summary><ul className="plain">
        {tier === 'website' ? <><li>Your website and guest list open right after payment, in your browser. We also email your receipt.</li><li>Hosted for 18 months from today. It does not renew. We email you 30 days before it ends, and erase the guest list 30 days after.</li><li>Nobody can see it until you publish.</li></> : tier === 'budget' ? <><li>Your plan opens right after payment, in your browser. We also email your receipt.</li><li>Your plan needs no extra software. The venue workbook needs Microsoft Excel on a computer.</li><li>Prices come from vendors’ own websites. They are not quotes, and tax, tips and fees are often extra.</li></> : <><li>Download right after payment. We also email your receipt.</li><li>The workbooks need Microsoft Excel on a computer. PDFs open on any phone.</li></>}<li>For one wedding. Share it with your partner and helpers.</li>
        <li>{refund ? `Refunds: ${refund}` : 'Refund terms will be shown here before the shop opens.'}</li><li>Questions: <a href={`mailto:${me.supportEmail}`}>{me.supportEmail}</a></li>
      </ul></details>
    </div>
  )
}

/** The older products closed to new buyers. People who own one can still read its page. */
export function Retired({ tier, children }: { tier: Tier; children: ReactNode }) { const { me, ready } = usePlan(); return ready && !me.forSale.includes(tier) && !includedTiers(me.tier).includes(tier) ? <Navigate to="/plan/budget-planner" replace /> : <>{children}</> }

export function Dialog({ label, title, children, full, variantClass = 'btn alt' }: { label: string; title: string; children: (close: () => void) => ReactNode; full?: { to: string; text: string }; variantClass?: string }) {
  const ref = useRef<HTMLDialogElement>(null), opener = useRef<HTMLButtonElement>(null), id = useId(); const [open, setOpen] = useState(false)
  const close = () => ref.current?.close()
  return <>
    <button ref={opener} className={variantClass} aria-haspopup="dialog" onClick={() => { ref.current?.showModal(); requestAnimationFrame(() => setTimeout(() => { setOpen(true); document.documentElement.classList.add('plan-dialog'); track('sample_open') })) /* the window appears first, then its contents */ }}>{label}</button>
    <dialog ref={ref} aria-labelledby={id} onClose={() => { setOpen(false); document.documentElement.classList.remove('plan-dialog'); opener.current?.focus() }} onClick={(e) => { if (e.target === ref.current) close() }}>
      <div className="dhead"><h2 id={id}>{title}</h2><button className="chip" onClick={close}>Close</button></div>
      <div className="dbody">{open && children(close)}{full && <p><Link to={full.to} onClick={close}>{full.text}</Link></p>}</div>
    </dialog>
  </>
}

/** Bottom button on phones. Appears only after the main one has scrolled away. */
/** `version` changes when the target is drawn again, so the new one is watched. */
export function useSticky(target: string, node: ReactNode, version = ''): ReactNode {
  const [show, setShow] = useState(false)
  useEffect(() => {
    const n = document.querySelector(target); if (!n) return
    let past = false
    const calc = () => { const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName ?? ''); setShow(past && !typing && !document.documentElement.classList.contains('plan-dialog')) }
    const o = new IntersectionObserver((e) => { past = !e[0].isIntersecting && e[0].boundingClientRect.top < 0; calc() }); o.observe(n)
    const m = new MutationObserver(calc); m.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    document.addEventListener('focusin', calc); document.addEventListener('focusout', calc)
    return () => { o.disconnect(); m.disconnect(); document.removeEventListener('focusin', calc); document.removeEventListener('focusout', calc) }
  }, [target, version])
  return show ? <div className="sticky">{node}</div> : null
}

/** A wedding photo behind a hero or a closing band. The small file is for phones. */
export const photo = (name: 'reception' | 'lawn' | 'bride' | 'barn', at?: string) => ({ '--sm': `url(/plan/photo/${name}-900.webp)`, '--lg': `url(/plan/photo/${name}.webp)`, ...(at ? { '--at': at } : {}) }) as React.CSSProperties
export const Pic = ({ name, alt }: { name: string; alt: string }) => <img className="pic" src={`/plan/photo/${name}.webp`} width={900} height={900} alt={alt} loading="lazy" decoding="async" />
export const Closing = ({ bg, title, text, children }: { bg: Parameters<typeof photo>[0]; title: ReactNode; text: string; children: ReactNode }) => <section className="photo cta noprint" style={photo(bg)}><div className="wrap"><h2>{title}</h2><p className="lede">{text}</p><div className="row">{children}</div></div></section>
export const Shot = ({ src, alt, w, h, caption, eager }: { src: string; alt: string; w: number; h: number; caption?: string; eager?: boolean }) => (
  <figure><div className="scroll" tabIndex={0} role="group" aria-label={`${alt}. Scroll sideways to see it all on a small screen.`}><img className="shot" src={`/plan/${src}`} alt={alt} width={w} height={h} loading={eager ? 'eager' : 'lazy'} decoding="async" /></div>{caption && <figcaption>{caption}</figcaption>}</figure>
)
export const Faq = ({ items }: { items: [string, ReactNode][] }) => <section><div className="wrap" style={{ maxWidth: 820 }}><h2>Good questions</h2>{items.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div></section>
export const NumberField = ({ label, value, onChange, hint, money, max = 10_000_000 }: { label: string; value: number | null; onChange: (n: number | null) => void; hint?: string; money?: boolean; max?: number }) => {
  const id = useId(); const [text, setText] = useState(value === null ? '' : String(value)); const [bad, setBad] = useState(false); const last = useRef(value)
  useEffect(() => { if (value !== last.current) { last.current = value; setText(value === null ? '' : String(value)); setBad(false) } }, [value])
  return <div><label htmlFor={id}>{label}{money && <span className="sr"> in dollars</span>}</label>
    <input id={id} inputMode={money ? 'decimal' : 'numeric'} autoComplete="off" value={text} aria-invalid={bad} aria-describedby={bad || hint ? `${id}h` : undefined} placeholder={money ? '$' : ''} onChange={(e) => {
      setText(e.target.value); const t = e.target.value.replace(/[$,\s]/g, ''); if (!t) { setBad(false); last.current = null; onChange(null); return }
      const ok = (money ? /^\d+(\.\d{0,2})?$/ : /^\d+$/).test(t) && Number(t) <= max; setBad(!ok); if (ok) { last.current = Number(t); onChange(Number(t)) }
    }} />
    {(bad || hint) && <span id={`${id}h`} className={bad ? 'err' : 'hint'} role={bad ? 'alert' : undefined}>{bad ? `Enter a number from 0 to ${max.toLocaleString('en-US')}.` : hint}</span>}</div>
}
/** Saves once the year is complete, so typing 2027 does not save the year 2. */
export function DateInput({ id, value, onSet }: { id: string; value: string; onSet: (v: string) => void }) {
  const [v, setV] = useState(value); const seen = useRef(value)
  if (seen.current !== value) { seen.current = value; setV(value) }
  return <input id={id} type="date" min="2020-01-01" max="2099-12-31" value={v} onChange={(e) => { const x = e.target.value; setV(x); if (!x || /^20[2-9]\d-/.test(x)) onSet(x) }} />
}
