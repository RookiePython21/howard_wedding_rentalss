// The $27 offer. Shows the couple's own numbers when we have them, and the real planner screens with a made-up wedding.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { BuyButton, Closing, Faq, photo, PurchaseBox, Shell, usePlan, useSticky } from '../ui'
import { api } from '../client'
import type { Summary } from '../budget'
import { buyLabel, usd } from '../catalog'
import { Numbers, pitch } from '../offer'
import { Compare, Guests, Messages, Save } from '../planner'
import { samplePlan } from '../samplePlan'
import { budgetToken } from '../PlanEntry'

type Latest = { id: string | null; status: string; summary: Summary | null }
const Sticky = () => { const { me } = usePlan(); return <a className="btn" href="#buy-budget">{buyLabel(me.quotes.budget)}</a> }
const INSIDE: [string, string][] = [
  ['A budget with your numbers', 'Planned, estimated, committed and paid, for every part of the wedding.'], ['Vendors side by side', 'Your local list is already in it. Add your own vendors and quotes.'],
  ['The fees people miss', 'Delivery, setup, gratuity, tax and more. If you do not know a fee yet, it says so.'], ['Ways to save', 'Say what matters most, then see which swaps save money and what you would give up.'],
  ['Messages ready to send', 'Ask for a full quote, a missing fee or a smaller package. Each one is written from your plan.'], ['Deposits and due dates', 'What you paid, what is left, and an email before each payment if you want one.'],
  ['What to book next', 'A timeline built from your wedding date. Change any date.'], ['A guest list what-if', 'Slide the guest count and watch the total move.'],
]
export default function BudgetPlanner() {
  const [b, setB] = useState<Latest | null>(null), [note, setNote] = useState(''), sample = useMemo(samplePlan, []), noop = () => undefined, sticky = useSticky('#main-cta', <Sticky />)
  useEffect(() => { const t = budgetToken(); (t ? api<Latest>('claim', { token: t }).catch((e) => { setNote(e.message); return api<Latest>('my-budget') }) : api<Latest>('my-budget')).then(setB).catch(() => undefined) }, [])
  // The search may still be running when someone comes straight here.
  useEffect(() => { if (b?.status !== 'working' || !b.id) return; const t = setInterval(() => { void api<Latest>('my-budget').then(setB).catch(() => undefined) }, 10_000); return () => clearInterval(t) }, [b?.status, b?.id])
  // Links in our emails open at the example they talk about.
  useEffect(() => { const see = new URLSearchParams(window.location.search).get('see'); if (see && /^(compare|guests|messages)$/.test(see)) setTimeout(() => document.getElementById(`see-${see}`)?.scrollIntoView(), 150) }, [])
  const s = b?.summary ?? null, p = pitch(s)
  return <Shell title="Personalized Wedding Budget & Vendor Planner" description="Turn your free wedding budget into a plan. Compare local vendors, find hidden fees, track deposits and see what your guest list costs. $27, one payment." sticky={sticky}>
    <section className="hero photo" style={photo('reception')}><div className="wrap cols h"><div className="intro"><p className="eye">Personalized Wedding Budget & Vendor Planner</p><h1>{p.title[0]} <em>{p.title[1]}</em></h1><p className="lede">{p.text}</p><div id="main-cta" className="row"><BuyButton tier="budget" /></div><Terms /></div>
      <div className="sheet"><h2 style={{ fontSize: 26 }}>{s ? 'Your numbers' : 'See where you stand'}</h2>{b?.status === 'working' && <p className="note" role="status">We are still checking prices near you. Your numbers will show up here.</p>}{note && <p className="note">{note}</p>}<Numbers s={s} />{!s && b?.status !== 'working' && <p style={{ margin: '14px 0 0' }}><Link to="/plan/cost">Get your free budget first</Link></p>}</div></div></section>
    <section id="see-compare"><div className="wrap"><h2>Compare the full cost, not the first price</h2><p>Sample Kitchen quotes $8 less per guest than Sample Table. Once its fees are in, it costs $593 more.</p><div className="card"><Compare w={sample} cat="caterers" /></div><p className="hint" style={{ marginTop: 10 }}>The real planner with a made-up wedding.</p></div></section>
    <section><div className="wrap"><h2>See what each choice does to the total</h2><p>Try it. Press the button, or pick the swaps yourself.</p><div className="stack"><Save w={sample} set={noop} today="2026-12-24" demo /></div></div></section>
    <section id="see-guests"><div className="wrap cols e"><div><h2>Move the guest list, watch the total</h2><p>Dinner grows with every guest. A photographer does not. The planner keeps the two apart, and warns you when a venue is too small.</p></div><Guests w={sample} set={noop} today="2026-12-24" demo /></div></section>
    <section id="see-messages"><div className="wrap"><h2>Ask better questions before you pay</h2><p>Pick a vendor and a message. This one is written for a made-up wedding. Yours uses your own plan.</p><Messages w={sample} set={noop} today="2026-12-24" /></div></section>
    <section><div className="wrap"><h2>What is inside</h2><div className="inside">{INSIDE.map(([t, x]) => <div key={t}><h3>{t}</h3><p>{x}</p></div>)}</div></div></section>
    <section><div className="wrap cols e"><div><h2>You already did the first part</h2><p>Your town, guest count, budget and local vendors move in for you. You never fill in the same form twice.</p><p>It opens on your phone or computer right after payment, and it saves as you go. Sign in by email on any other device.</p></div><PurchaseBox tier="budget" /></div></section>
    <Faq items={[['Will this save us money?', 'It shows you where you could, with real prices next to each other. What you save depends on what you choose, so we do not promise an amount.'], ['Are these prices quotes?', 'No. Prices we find are ones vendors post on their own sites, and each one shows where we saw it and when. Once a vendor sends a quote, you mark it as one.'], ['We have not done the free budget.', <>Start with <Link to="/plan/cost">the free budget</Link>, so your plan opens with local vendors in it. You can also buy first and do it after.</>], ['Can we both use it?', 'Yes. Your partner can sign in with the email you used at checkout. If you both change something at the same moment, the later one is asked to redo it.'], ['Do I need Excel?', 'Not for the planner. It runs in your browser. The Venue & Budget Kit that comes with it includes an Excel workbook.'], ['What if we want the full planner workbook later?', `What you pay now comes off its price.`]]} />
    <Closing bg="bride" title={<>Know what you can afford <em>before you sign</em></>} text="One payment. No subscription."><BuyButton tier="budget" /></Closing>
  </Shell>
}
const Terms = () => { const { me } = usePlan(), q = me.quotes.budget; return <p className="hint" style={{ marginTop: 14 }}>{q.owned ? 'You already own this.' : q.prior ? `You paid ${usd(q.paidCents)} · ${usd(q.dueCents)} remaining · ${usd(q.totalCents)} total` : 'One payment. No subscription.'}</p> }
