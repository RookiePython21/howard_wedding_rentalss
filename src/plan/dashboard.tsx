// The one-screen wedding dashboard: six tiles, one idea each. Everything is worked out from the saved draft.
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { usd } from './catalog'
import { unpriced, type Draft } from './draft'
import { CATEGORIES, CATEGORY_LABEL, FEE_CHECKS, feeQuestions, type CategoryId, type PlanResult, type Scenario } from './engine'
import { daysUntil, squarify } from './treemap'
import { DateInput } from './ui'

export type Stage = 'booked' | 'quote' | 'target' | 'open'
export const STAGE_LABEL: Record<Stage, string> = { booked: 'Booked', quote: 'Quote in', target: 'Your target', open: 'No price yet' }
export const stageOf = (d: Draft, id: CategoryId): Stage => { const c = d.categories[id]; return c.booked ? 'booked' : c.quoteCents !== null ? 'quote' : c.targetCents !== null ? 'target' : 'open' }
/** Whole dollars. Exact cents stay in the line editor and the report. */
export const whole = (cents: number) => usd(Math.round(cents / 100) * 100)
const SHORT: Partial<Record<CategoryId, string>> = { rentals: 'Rentals', decor: 'Decor', misc: 'Extras', weather: 'Weather' }

function MoneyMap({ d, r, onPick }: { d: Draft; r: PlanResult; onPick: (id: CategoryId | null) => void }) {
  const ref = useRef<HTMLDivElement>(null); const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => { const n = ref.current; if (!n) return; const f = () => setSize({ w: n.clientWidth, h: n.clientHeight }); f(); const o = new ResizeObserver(f); o.observe(n); return () => o.disconnect() }, [])
  const items = useMemo(() => CATEGORIES.map(([id], i) => ({ id, cents: r.lines[i].amount?.base ?? 0 })).filter((x) => x.cents > 0).sort((a, b) => b.cents - a.cents), [r])
  const blocks = useMemo(() => {
    // Show as many lines as have room for a readable label. The rest share one block.
    for (let n = items.length; n > 0; n--) {
      const top = items.slice(0, n), rest = items.slice(n), more = rest.reduce((s, x) => s + x.cents, 0)
      const all = [...top.map((x) => ({ ...x, id: x.id as CategoryId | null, name: SHORT[x.id] ?? CATEGORY_LABEL[x.id] })), ...(more ? [{ id: null, cents: more, name: `${rest.length} smaller` }] : [])]
      const boxes = squarify(all.map((x) => x.cents), size.w, size.h)
      if (!boxes.length) return []
      if (n === 1 || boxes.every((b, i) => b.h >= 52 && b.w >= Math.max(all[i].name.length * (size.w < 420 ? 7.7 : 8.6), 48) + 20)) return all.map((x, i) => ({ ...x, ...boxes[i] }))
    }
    return []
  }, [items, size])
  const sum = items.reduce((s, x) => s + x.cents, 0)
  return <div className="map" ref={ref} role="group" aria-label="Where the money goes. Each block is sized by its cost.">{blocks.map((b) => {
    const share = Math.round((b.cents / sum) * 100), stage = b.id ? stageOf(d, b.id) : null, big = b.w > 190 && b.h > 130
    const about = `${b.id ? CATEGORY_LABEL[b.id] : b.name + ' lines'}, ${whole(b.cents)}, ${share}% of the lines${stage ? `, ${STAGE_LABEL[stage].toLowerCase()}` : ''}. ${b.id ? 'Change it' : 'See them all'}`
    return <button key={b.id ?? 'rest'} className={`block ${stage ?? 'rest'}${big ? ' lg' : ''}`} title={about} aria-label={about} onClick={() => onPick(b.id)} style={{ left: b.x, top: b.y, width: b.w, height: b.h }}>
      <span><b>{b.name}</b><em>{whole(b.cents)}</em>{big && <i>{share}%</i>}</span></button>
  })}{!items.length && <div className="start"><p><strong>Got a price already?</strong> Tap it to add it. This fills in as you go.</p><div className="chips">{unpriced(d).map((id) => <button key={id} className="chip" onClick={() => onPick(id)}>{SHORT[id] ?? CATEGORY_LABEL[id]}{d.mustHaves.includes(id) && <small> must-have</small>}</button>)}</div></div>}</div>
}

export function Dashboard({ d, r, scenarios, change, onPick }: { d: Draft; r: PlanResult; scenarios: Scenario[]; change: (n: Draft) => void; onPick: (id: CategoryId | null) => void }) {
  const gap = r.gapCents ?? 0, top = Math.max(r.total.base, d.budgetCents, 1), extra = r.fees.base + r.tax.base + r.contingency.base
  const live = CATEGORIES.map(([id], i) => ({ id, r: r.lines[i] })).filter((x) => x.r.counted).map((x) => ({ id: x.id, stage: stageOf(d, x.id), cents: x.r.amount!.base }))
  const open = unpriced(d).length, total = live.length + open, priced = live.length > 0, some = priced && open > 0
  const by = (s: Stage) => live.filter((x) => x.stage === s), cents = (s: Stage) => by(s).reduce((a, x) => a + x.cents, 0)
  const booked = CATEGORIES.filter(([id]) => d.categories[id].booked && !d.categories[id].skip).length
  const asks = feeQuestions(d.fees), days = daysUntil(d.date), step = (n: number) => change({ ...d, guests: Math.min(5000, Math.max(0, d.guests + n)), guestsAssumed: false })
  const moves = scenarios.some((x) => x.deltaCents !== 0)
  return <div className="board">
    <div className="tile lead">
      <h2>{!priced ? 'Your budget' : some ? 'Added up so far' : 'Projected cost'}</h2><span className="num" aria-live="polite">{whole(priced ? r.total.base : d.budgetCents)}</span>
      <p className="say">{!priced ? 'No prices in yet. Add your first one to start the count.' : gap > 0 ? <><strong>{whole(gap)} over</strong> your {whole(d.budgetCents)} budget</> : gap < 0 ? <><strong>{whole(-gap)} left</strong> of your {whole(d.budgetCents)} budget{some && `, with ${open} ${open === 1 ? 'line' : 'lines'} still to price`}</> : <>Matches your {whole(d.budgetCents)} budget</>}{d.budgetAssumed && ' (placeholder)'}</p>
      <div className="meter" aria-hidden="true"><i style={{ width: `${(Math.min(r.total.base, d.budgetCents) / top) * 100}%` }} />{gap > 0 && <b style={{ width: `${(gap / top) * 100}%` }} />}</div>
      <dl>{(['booked', 'quote', 'target'] as Stage[]).map((s) => <div key={s}><dt>{s === 'booked' ? 'Booked' : s === 'quote' ? 'Quotes in' : 'Your targets'}</dt><dd>{whole(cents(s))}</dd></div>)}{extra > 0 && <div><dt>Fees, tax, cushion</dt><dd>{whole(extra)}</dd></div>}</dl>
    </div>
    <div className="tile money"><div className="thead"><h2>Where the money goes</h2><ul className="key">{(['booked', 'quote', 'target'] as Stage[]).map((s) => <li key={s} className={s}>{STAGE_LABEL[s]}</li>)}</ul></div><MoneyMap d={d} r={r} onPick={onPick} /></div>
    <div className="tile date">
      <h2>{days === null ? 'The big day' : days > 0 ? 'Days to go' : days === 0 ? 'It is here' : 'Days since'}</h2>
      {days === null ? <><label htmlFor="when">When is it?</label><DateInput id="when" value={d.date} onSet={(date) => change({ ...d, date })} /></>
        : <><span className="num">{days === 0 ? 'Today' : Math.abs(days).toLocaleString('en-US')}</span><p>{new Date(`${d.date}T12:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}{days >= 14 && <><br />{Math.floor(days / 7)} weeks to plan</>}</p></>}
    </div>
    <div className="tile guests">
      <div className="step"><h2>Guests</h2><button aria-label="10 fewer guests" onClick={() => step(-10)} disabled={d.guests === 0}>−</button><button aria-label="10 more guests" onClick={() => step(10)} disabled={d.guests >= 5000}>+</button></div>
      <span className="num" aria-live="polite">{d.guests.toLocaleString('en-US')}</span>
      <p>{!d.guests ? 'Add a guest count' : priced ? <><strong>{whole(r.total.base / d.guests)}</strong> per guest{some && ' so far'}</> : 'Your cost per guest shows here once a price is in.'}{d.guestsAssumed && ' (placeholder count)'}</p>
      {!moves && priced && d.guests > 0 && <p className="soft">Add a price per guest to see what 20 more would cost.</p>}
      {moves && <table><tbody>{scenarios.map((x) => <tr key={x.guests}><th scope="row">{x.guests} guests</th><td>{x.deltaCents === 0 ? 'No change' : `${x.deltaCents > 0 ? '+' : '-'}${whole(Math.abs(x.deltaCents))}`}</td></tr>)}</tbody></table>}
    </div>
    <div className="tile booked">
      <h2>Booked</h2><span className="num">{booked}<small> of {total}</small></span>
      <div className="pips" aria-hidden="true">{(['booked', 'quote', 'target'] as Stage[]).flatMap((s) => by(s).map((x) => <i key={x.id} className={s} />))}{Array.from({ length: open }, (_, i) => <i key={i} className="open" />)}</div>
      <p>{by('quote').length} {by('quote').length === 1 ? 'quote' : 'quotes'} in, {by('target').length + open} still to price</p>
    </div>
    <div className="tile asks">
      <h2>Questions to ask</h2><span className="num">{asks.length}<small> of {FEE_CHECKS.length}</small></span>
      <p>{asks.length ? <><strong>Next:</strong> {asks[0].question}</> : 'Every fee on the list has an answer.'}</p><a href="#fees">{asks.length ? 'Answer them' : 'Review them'}</a>
    </div>
  </div>
}
