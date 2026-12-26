// What the $27 planner leaves a couple with, for the top of its sales page. The sums come from the planner itself, run on
// the made-up couple, so the picture always matches the product.
import { usd } from './catalog'
import { dollars, verdict, type Summary } from './budget'
import { samplePlan } from './samplePlan'
import { fit, ideas, optionCost, scenarioTotal, totals } from './workspace'

const round = (c: number) => usd(Math.round(c / 100) * 100)
/** Exported for the tests. */
export function sampleResult() {
  const w = { ...samplePlan(), budgetCents: 18_500_00 }, plan = fit(w), before = totals(w).estimated, after = scenarioTotal(w, plan)
  const saves = Object.fromEntries(ideas(w).filter((i) => plan.picks[i.cat.id] === i.option.id).map((i) => [i.cat.id, i.saves]))
  const cost = (id: string) => optionCost(w.options.find((o) => o.id === id)!, w.guests).total!
  return { budget: w.budgetCents, before, after, over: before - w.budgetCents, left: w.budgetCents - after, saves, cheap: cost('c1'), fair: cost('c2') }
}
const Row = ({ kept, text, by }: { kept?: boolean; text: string; by?: number }) => <li className={kept ? 'kept' : 'swap'}><span>{text}</span>{by ? <strong>{round(by)} less</strong> : <strong>Kept</strong>}</li>

export function Result({ s }: { s: Summary | null }) {
  const r = sampleResult(), v = s && s.total.counted ? verdict(s) : null
  const small = <p className="hint">A made-up couple in the real planner. What you save depends on your vendors and your choices.</p>
  if (v?.kind === 'under' || v?.kind === 'close') return <div className="sheet result"><p className="tag">What your plan catches</p><h2>The “cheaper” caterer costs {round(r.cheap - r.fair)} more</h2>
    <div className="shift"><div className="was"><span>Looked cheaper</span><strong>$38 a guest</strong><small>{round(r.cheap)} after delivery, setup and service</small></div><div className="now"><span>Really cheaper</span><strong>$46 a guest</strong><small>{round(r.fair)} with everything included</small></div></div>
    <p>You see it before you sign, not when the bill comes.</p>{small}</div>
  return <div className="sheet result"><p className="tag">What your plan does</p><h2>The wedding they want, inside their budget</h2>
    <div className="shift"><div className="was"><span>Before</span><strong>{round(r.over)} over</strong><small>{round(r.before)} in quotes</small></div><div className="now"><span>With the planner</span><strong>{round(r.left)} left</strong><small>{round(r.after)} of {round(r.budget)}</small></div></div>
    <ul className="moves"><Row kept text="The barn venue" /><Row kept text="Dinner for 120, with staff" /><Row kept text="Their must-have photographer" /><Row text="Simpler flowers" by={r.saves.florists} /><Row text="A 4-hour DJ instead of 6" by={r.saves.djs} /></ul>
    {v?.kind === 'over' && <p><strong>You’re about {dollars(v.by)} over right now.</strong> Your plan opens with your own prices and vendors, ready to work on.</p>}{small}</div>
}
