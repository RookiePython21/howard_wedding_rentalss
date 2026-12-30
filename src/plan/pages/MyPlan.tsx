// The couple's own planner. Loads after purchase, saves as they type, and never overwrites a newer copy.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { BuyButton, Shell, usePlan } from '../ui'
import { CatererPaper, GuestList, SetUp, useSite, Website } from '../siteui'
import { nextStep, type Go } from '../site'
import { api, ApiError } from '../client'
import { hasPlan } from '../catalog'
import { longDate, type Workspace } from '../workspace'
import { Wedding } from '../wedding'
import { Budget, Guests, Messages, Overview, Paper, Payments, Save, TABS, Timeline, Vendors, type Tab } from '../planner'

interface Loaded { id: string; rev: number; plan: Workspace; waiting: string | null; more: boolean }
const day = () => new Date().toLocaleDateString('en-CA')
type Any = Tab | 'website'
const ALL: [Any, string][] = TABS.flatMap(([t, l]): [Any, string][] => (t === 'guests' ? [['guests', 'Guests'], ['website', 'Website']] : [[t, l]]))
const fromHash = (or: Any): Any => ALL.find(([t]) => `#${t}` === window.location.hash)?.[0] ?? or
type State = 'saved' | 'saving' | 'offline'

function Planner({ first }: { first: Loaded }) {
  const { me } = usePlan(), owns = me.tier === 'website'
  const home: Any = first.plan.options.length || first.waiting || !owns ? 'wedding' : 'overview' // someone who came only for the website has no vendors yet
  const [w, setW] = useState(first.plan), [tab, setTab] = useState<Any>(() => fromHash(home)), [state, setState] = useState<State>('saved'), [note, setNote] = useState(''), [waiting, setWaiting] = useState(first.waiting), [more, setMore] = useState(first.more), [copy, setCopy] = useState(0)
  const today = day(), at = useRef({ rev: first.rev, w: first.plan, dirty: false, busy: false, timer: 0 }), tabs = useRef<HTMLDivElement>(null)
  const take = useCallback((r: { rev: number; plan: Workspace }) => { Object.assign(at.current, { rev: r.rev, w: r.plan, dirty: false }); setW(r.plan); setCopy((n) => n + 1) }, [])
  const push = useCallback(async () => {
    const a = at.current; clearTimeout(a.timer); if (a.busy || !a.dirty) return
    a.busy = true; a.dirty = false; setState('saving'); let wait = 300
    try { a.rev = (await api<{ rev: number }>('plan', { id: first.id, rev: a.rev, plan: a.w })).rev; if (!a.dirty) setState('saved') } catch (e) {
      const x = e as ApiError
      if (x.code === 'changed') { take(x.data); setState('saved'); setNote('This plan was changed on another device, so we opened that copy. Please redo your last change.') } else { a.dirty = true; setState('offline'); setNote(x.status === 401 ? 'You are signed out. Sign in again to save.' : x.message); wait = 8000 }
    }
    a.busy = false; if (a.dirty) { clearTimeout(a.timer); a.timer = window.setTimeout(push, wait) }
  }, [first.id, take])
  const set = (n: Workspace) => { const a = at.current; a.w = n; a.dirty = true; setW(n); setNote(''); setState('saving'); clearTimeout(a.timer); a.timer = window.setTimeout(push, 700) }
  useEffect(() => {
    const hide = () => { if (document.hidden) void push() }, leave = (e: BeforeUnloadEvent) => { if (at.current.dirty || at.current.busy) { void push(); e.preventDefault() } }, hash = () => setTab(fromHash(home))
    document.addEventListener('visibilitychange', hide); window.addEventListener('beforeunload', leave); window.addEventListener('hashchange', hash)
    return () => { document.removeEventListener('visibilitychange', hide); window.removeEventListener('beforeunload', leave); window.removeEventListener('hashchange', hash); void push() }
  }, [push, home])
  // Vendors from a free search that is still running drop in when it finishes.
  useEffect(() => { if (!waiting && !more) return; const began = Date.now(), t = setInterval(() => { if (at.current.dirty || at.current.busy || Date.now() - began > 20 * 60_000) return; void api<Loaded>('plan').then((r) => { if (at.current.dirty || at.current.busy) return; if (r.rev !== at.current.rev) take(r); setWaiting(r.waiting); setMore(r.more) }).catch((e: { status?: number }) => { if (e.status === 401) window.location.reload() }) }, 10_000); return () => clearInterval(t) }, [waiting, more, take])
  useEffect(() => { const n = document.getElementById(`t-${tab}`), box = tabs.current; if (n && box) box.scrollLeft = n.offsetLeft - box.offsetLeft - (box.clientWidth - n.offsetWidth) / 2 }, [tab])
  const sells = !owns && me.forSale.includes('website'), site = useSite(owns), [sheet, setSheet] = useState(false), shown = ALL.filter(([t]) => t !== 'website' || owns || sells)
  useEffect(() => { if (!sheet) return; const end = () => setSheet(false); window.addEventListener('afterprint', end); const t = setTimeout(() => window.print(), 80); return () => { clearTimeout(t); window.removeEventListener('afterprint', end) } }, [sheet])
  const step = nextStep(w, owns ? site.site && { published: site.site.published, content: site.site.draft, households: site.site.households } : null, today), hop = (g: Go) => go(g === 'seating' ? 'guests' : g)
  const setting = owns && site.site === null, loading = owns && site.site === undefined
  const go = (t: Any) => { setTab(t); window.history.replaceState(null, '', `#${t}`); tabs.current?.scrollIntoView({ block: 'start' }); document.getElementById(`t-${t}`)?.focus({ preventScroll: true }) }
  const erase = async () => { if (!window.confirm('Erase everything in your plan? You cannot undo this.')) return; try { take(await api<{ rev: number; plan: Workspace }>('plan', { id: first.id, rev: at.current.rev, plan: at.current.w, reset: true })); setNote('Your plan is empty now.') } catch (x) { setNote((x as ApiError).message) } }
  const p = { w, set, today }, keys = shown.map(([t]) => t)
  return <><section className="hero dash planner noprint"><div className="wrap"><div className="dtop"><div><h1>Your wedding plan</h1><p className="under">{[w.town && `${w.town}${w.state ? `, ${w.state}` : ''}`, w.date && longDate(w.date), `${w.guests} guests`].filter(Boolean).join(' · ')}</p></div><div className="row"><span className="saved" role="status">{state === 'offline' || site.state === 'offline' ? 'Not saved yet' : state === 'saving' || site.state === 'saving' ? 'Saving…' : 'Saved'}</span><button className="btn alt" onClick={() => window.print()}>Print or save as PDF</button></div></div>
    <div className="tabs" ref={tabs} role="tablist" aria-label="Your plan">{shown.map(([t, l], i) => <button key={t} id={`t-${t}`} role="tab" className="chip" aria-selected={t === tab} aria-controls="panel" tabIndex={t === tab ? 0 : -1} onClick={() => go(t)} onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) go(keys[(i + d + keys.length) % keys.length]) }}>{l}</button>)}</div>
    {note && <p className="note" role="alert">{note}</p>}{waiting && <p className="note" role="status">We are still checking prices near {w.town || 'you'}. Vendors will show up here in a few minutes. If too few of them post prices to build your plan, we refund you automatically.</p>}
    {!waiting && !w.options.length && tab !== 'website' && tab !== 'wedding' && !(owns && tab === 'guests') && <p className="note">Your plan has no vendors yet. <Link to="/plan/cost">Run the free search</Link>{w.town ? ` for ${w.town}` : ''} and they move in here, or add your own on the Vendors tab.</p>}
    <div id="panel" role="tabpanel" aria-labelledby={`t-${tab}`} className="stack" key={`${tab}${copy}`}>{(tab === 'website' || (tab === 'guests' && owns)) && <>{site.note && <p className="note" role="alert">{site.note}</p>}{loading ? <p className="note" role="status">{site.note ? <button className="link" onClick={site.reload}>Try again</button> : 'Opening your website…'}</p> : setting ? <SetUp t={site} w={w} /> : tab === 'website' ? (owns ? <Website t={site} go={go} /> : <SiteCard />) : <GuestList t={site} w={w} set={set} print={() => setSheet(true)} go={go} />}</>}{tab === 'overview' && <div className="card next"><p className="hint">Do this next</p><h2>{step.title}</h2><p>{step.text}</p><button className="btn" onClick={() => hop(step.go)}>{step.button}</button></div>}{tab === 'website' ? null : tab === 'wedding' ? <Wedding w={w} set={set} more={more} waiting={!!waiting} /> : tab === 'overview' ? <Overview {...p} go={go} /> : tab === 'budget' ? <Budget {...p} /> : tab === 'vendors' ? <Vendors {...p} /> : tab === 'save' ? <Save {...p} /> : tab === 'guests' ? <><Guests {...p} />{sells && <SiteCard />}</> : tab === 'payments' ? <Payments {...p} /> : tab === 'timeline' ? <Timeline {...p} /> : <Messages {...p} />}</div>
    <div className="row" style={{ marginTop: 28 }}><Link to="/plan/order">My purchases and files</Link><button className="link" onClick={erase}>Erase my plan</button></div></div></section>{sheet && site.site ? <CatererPaper site={site.site} /> : <Paper w={w} today={today} />}</>
}
const SiteCard = () => <div className="card quiet"><h2>Let your guests fill in the count</h2><p>Text one link. Guests tap yes or no and pick a meal. You see the new headcount, and what it does to your budget, before you change anything.</p><div className="row"><Link className="btn" to="/plan/website">Preview our wedding website</Link></div><p className="hint" style={{ marginTop: 12 }}>What you already paid comes off the price.</p></div>
function Body() {
  const { me, ready, failed } = usePlan(), mine = hasPlan(me.tier), [r, setR] = useState<Loaded | null>(null), [err, setErr] = useState<ApiError | null>(null)
  const load = useCallback(() => { setErr(null); api<Loaded>('plan').then(setR).catch(setErr) }, []); useEffect(() => { if (mine) load() }, [mine, load])
  if (r) return <Planner first={r} />
  const out = err ? err.status === 401 : ready && !failed && !mine
  return <section className="hero"><div className="wrap" style={{ maxWidth: 820 }}><h1>Your wedding plan</h1>{!err && !out ? <p className="lede" role="status">Opening your plan…</p> : out ? <><p className="lede">There is no plan open in this browser. If you bought it on another device, sign in with the email you used at checkout.</p><div className="row"><Link className="btn" to="/plan/access?next=/plan/my-plan">Sign in by email</Link>{ready && !me.tier && <Link to="/plan/budget-planner">See what the plan does</Link>}</div>{me.tier === 'venue' && <div style={{ marginTop: 24 }}><p>You own the venue kit. Add the online plan and what you paid comes off.</p><BuyButton tier="budget" /></div>}</> : <><p className="lede" role="alert">{err?.message}</p><button className="btn" onClick={load}>Try again</button></>}</div></section>
}
export default function MyPlan() { return <Shell title="Your Wedding Plan" description="Your private wedding budget and vendor plan." noindex><Body /></Shell> }
