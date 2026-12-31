// The $27 page: her wedding, built to her number. The top says everything she gets. Below it is the real screen with a
// made-up couple.
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Closing, Faq, PurchaseBox, Shell, usePlan, useSticky } from '../ui'
import { api, keepSearch } from '../client'
import { buildWedding, startPlan, withKeep } from '../build'
import { GETS } from '../gets'
import { heroKey, MainCta, OfferHero, Relief, stickyFor, type Latest } from '../offer'
import { sampleFound } from '../samplePlan'
import { Wedding } from '../wedding'
import { budgetToken } from '../PlanEntry'

const sample = () => buildWedding(withKeep(startPlan(sampleFound(), 'sample', '2026-12-26'), ['photographers']))
const Sticky = ({ l }: { l: Latest | null }) => { const { me } = usePlan(); return <>{stickyFor(l?.offer ?? null, me.quotes.budget.owned, l?.wait)}</> }
const STEPS: [string, string][] = [
  ['We check your number, free', 'You tell us your town, your guests, what you need and what you hope to spend. We read the prices local vendors post online.'],
  ['We show you what fits', 'We suggest a vendor for each thing, with others to compare when we find them. What you won’t give up stays, and we look for savings on the rest. If local prices run over, we show you by how much before you pay.'],
  ['You choose who to book', 'Swap any vendor you don’t love. Copy each email and send it. Type in what they quote you, and your total updates. If one is booked, swap in a backup.'],
]
export default function BudgetPlanner() {
  const [l, setL] = useState<Latest | null>(null), [note, setNote] = useState(''), [w, setW] = useState(sample), sticky = useSticky('#main-cta', <Sticky l={l} />, heroKey(l?.offer ?? null, l?.wait)), saved = useCallback((x: Latest) => setL(x), [])
  useEffect(() => { const t = budgetToken(); if (t) keepSearch(t); (t ? api<Latest>('claim', { token: t }).catch((e) => { setNote(e.message); return api<Latest>('my-budget') }) : api<Latest>('my-budget')).then(setL).catch(() => undefined) }, [])
  // The search may still be running when someone comes straight here.
  useEffect(() => { if (l?.status !== 'working' || !l.id) return; const t = setInterval(() => { void api<Latest>('my-budget').then(setL).catch(() => undefined) }, 10_000); return () => clearInterval(t) }, [l?.status, l?.id])
  const o = l?.offer ?? null, wait = l?.wait
  return <Shell title="Your Whole Wedding, Built to Fit Your Budget" description="Compare local vendors for each thing you need, matched to your number. You choose who to book. Prices, phone numbers, backups and emails ready to send. Check free first, then $27, one time." sticky={sticky}>
    <OfferHero l={l} onSaved={saved}>{l?.status === 'working' && <p className="note" role="status" style={{ marginTop: 12 }}>We’re still checking prices near you. This page updates when we’re done.</p>}{note && <p className="note" style={{ marginTop: 12 }}>{note}</p>}</OfferHero>
    <Relief things={l?.summary?.rows.length ?? wait?.cats.length} />
    <section id="see"><div className="wrap planner"><h2>This is what opens when you buy</h2><p>Try it. Swap a vendor and watch the total. This couple and these vendors are made up. Yours are real and near your town.</p><div className="stack"><Wedding w={w} set={setW} demo /></div></div></section>
    <section><div className="wrap"><h2>How it works</h2><ol className="steps">{STEPS.map(([t, x]) => <li key={t}><h3>{t}</h3><p>{x}</p></li>)}</ol></div></section>
    <section><div className="wrap cols e"><div><h2>Everything you get</h2><div className="stack">{GETS.map(([t, x]) => <div key={t}><h3>{t}</h3><p style={{ margin: 0 }}>{x}</p></div>)}</div></div><PurchaseBox tier="budget" action={<MainCta o={o} wait={wait} />} /></div></section>
    <Faq items={[['What if you can’t build it for my number?', 'We tell you before you pay. You see the closest total we found and how far over it is. If you still want the plan, we search again for lower prices, and each email asks the vendor what they can do for your budget. We can’t promise it gets all the way down. If too few vendors near you post prices, we don’t sell you a plan at all.'], ['Can I buy before the price check is done?', 'Yes. The check takes a few minutes, and you can buy while it runs. You won’t see your total first, and it may come out over your number. If too few vendors post prices to build your plan, we refund you automatically.'], ['Are these prices quotes?', 'No. They’re prices vendors post on their own websites. Many are starting prices, and tax, tips and fees are often extra. Each email asks the vendor for the full price, so you know before you book.'],
      ['I already got your free list. What’s different?', 'The free list shows up to five vendors for each thing and the average price. The plan suggests a mix that fits your number, or the closest we found, and updates the total as you swap vendors. It also searches again for lower prices and writes your emails. You make every choice.'], ['Will the vendors be free on my date?', 'We can’t know until you ask. That’s why you get backups, and an email that asks about your date first.'],
      ['What if nobody near me posts prices?', <>If the free check is done, we tell you before you pay. If you buy while it’s still running, we refund you automatically. <Link to="/plan/cost">Run the free check</Link></>], ['Can my partner use it?', 'Yes. They can sign in with the email you used at checkout.'], ['Do I need Excel?', 'Not for your plan. It opens on your phone or computer. The venue workbook that comes with it needs Excel.']]} />
    <Closing bg="bride" title={<>See the wedding <em>you can afford</em></>} text={wait ? 'We’re checking prices near you now.' : 'The check is free. You see your total before you pay.'}><MainCta o={o} wait={wait} /></Closing>
  </Shell>
}
