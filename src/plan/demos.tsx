// Small working examples. All of them use the same made-up wedding as the sample files.
import { useState } from 'react'
import { usd } from './catalog'
import { calculate, FEE_CHECKS, fixed, type FeeId, type Inclusion, type Line } from './engine'
import { SAMPLE } from './sample'
import { NumberField } from './ui'

const Example = () => <p className="hint">Example with made-up numbers.</p>
export function GuestCompare() {
  const [a, setA] = useState<number | null>(100), [b, setB] = useState<number | null>(120), [plate, setPlate] = useState<number | null>(75), [min, setMin] = useState<number | null>(null)
  const cost = (g: number) => calculate({ guests: g, seatsPerTable: 8, targetCents: null, fees: [], taxBps: 0, contingencyBps: 0, tipsCents: 0, depositsPaidCents: 0, lines: [{ id: 'c', category: 'catering', label: 'Dinner', unit: 'per_person', rate: fixed(Math.round((plate ?? 0) * 100)), minimumCents: min ? Math.round(min * 100) : undefined, status: 'estimated', inclusion: 'excluded', source: 'You' } as Line] })
  const x = cost(a ?? 0), y = cost(b ?? 0), d = y.total.base - x.total.base; const binds = x.lines[0].minimumBinds && y.lines[0].minimumBinds
  return <div className="sheet"><h3>Compare two guest counts</h3>
    <div className="grid2"><NumberField label="First guest count" value={a} onChange={setA} max={5000} /><NumberField label="Second guest count" value={b} onChange={setB} max={5000} /><NumberField label="Dinner per guest" money value={plate} onChange={setPlate} max={10000} /><NumberField label="Food minimum, if any" money value={min} onChange={setMin} /></div>
    <table className="ledger" style={{ marginTop: 16 }}><tbody><tr><th scope="row">{a ?? 0} guests</th><td>{usd(x.total.base)}</td></tr><tr><th scope="row">{b ?? 0} guests</th><td>{usd(y.total.base)}</td></tr></tbody></table>
    <p aria-live="polite" style={{ marginTop: 16 }}><span className="big wine">{d < 0 ? '-' : '+'}{usd(Math.abs(d))}</span>{binds ? 'No change, because the food minimum covers both counts.' : 'Dinner only, before fees and taxes.'}</p></div>
}
const STATES: [Inclusion, string][] = [['included', 'Included'], ['excluded', 'Costs extra'], ['unknown', 'Not sure'], ['inapplicable', 'Not needed']]
export function FeeCheck({ value, onChange }: { value: Partial<Record<FeeId, Inclusion>>; onChange: (id: FeeId, v: Inclusion) => void }) {
  const open = FEE_CHECKS.filter((f) => (value[f.id] ?? 'unknown') === 'unknown').length
  return <div>{FEE_CHECKS.map((f) => <div key={f.id} className="line"><label htmlFor={`fee-${f.id}`}>{f.label}</label><select id={`fee-${f.id}`} style={{ width: 160 }} value={value[f.id] ?? 'unknown'} onChange={(e) => onChange(f.id, e.target.value as Inclusion)}>{STATES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>{(value[f.id] ?? 'unknown') === 'unknown' && <p className="edit hint" style={{ margin: 0 }}>Ask: {f.question}</p>}</div>)}
    <p aria-live="polite" style={{ marginTop: 16 }}><strong>{open ? `${open} ${open === 1 ? 'question' : 'questions'} to ask before you pay a deposit.` : 'You have an answer for everything on this list.'}</strong></p></div>
}
export function VenueCompare({ editable }: { editable?: boolean }) {
  const A = SAMPLE.venueA; const [base, setBase] = useState<number | null>(4000), [b, setB] = useState<number | null>(5100); const [on, setOn] = useState([true, true, true]); const [cost, setCost] = useState<(number | null)[]>(A.extras.map((e) => e[1] / 100))
  const total = Math.round((base ?? 0) * 100) + cost.reduce<number>((s, c, i) => s + (on[i] ? Math.round((c ?? 0) * 100) : 0), 0), other = Math.round((b ?? 0) * 100), diff = total - other
  return <div className="sheet"><h3>Same guests, same terms</h3>
    {editable ? <div className="grid2"><NumberField label="Venue A rental" money value={base} onChange={setBase} />{A.extras.map(([n], i) => <NumberField key={n} label={n} money value={cost[i]} onChange={(v) => setCost(cost.map((c, k) => (k === i ? v : c)))} />)}<NumberField label="Venue B, all included" money value={b} onChange={setB} /></div> : null}
    <table className="ledger"><tbody><tr><th scope="row">Venue A rental</th><td>{usd(Math.round((base ?? 0) * 100))}</td></tr>
      {A.extras.map(([n], i) => <tr key={n}><th scope="row"><label className="tick" style={{ padding: 0 }}><input type="checkbox" checked={on[i]} onChange={() => setOn(on.map((v, k) => (k === i ? !v : v)))} />{n}</label></th><td>{on[i] ? usd(Math.round((cost[i] ?? 0) * 100)) : 'Included'}</td></tr>)}
      <tr><th scope="row">Venue A total</th><td>{usd(total)}</td></tr><tr><th scope="row">Venue B, all included</th><td>{usd(other)}</td></tr></tbody></table>
    <p aria-live="polite" style={{ margin: '16px 0 4px' }}><span className="big wine">{usd(Math.abs(diff))}</span>{diff > 0 ? 'less for Venue B.' : diff < 0 ? 'less for Venue A.' : 'They cost the same.'}</p><Example /></div>
}
export function DepositDemo() {
  const [paid, setPaid] = useState<number | null>(1000); const p = Math.round((paid ?? 0) * 100), t = SAMPLE.venueB.totalCents
  return <div className="sheet"><h3>Change the deposit</h3><NumberField label="Paid to the venue so far" money value={paid} onChange={setPaid} max={100000} />
    <table className="ledger" style={{ marginTop: 14 }}><tbody><tr><th scope="row">Signed price</th><td>{usd(t)}</td></tr><tr><th scope="row">Paid</th><td>{usd(p)}</td></tr><tr className="sum"><th scope="row">{p > t ? 'Paid too much' : 'Still to pay'}</th><td aria-live="polite">{usd(Math.abs(t - p))}</td></tr></tbody></table><p className="hint">The whole-wedding cost stays at {usd(SAMPLE.forecastCents)}. A payment is not a saving.</p><Example /></div>
}
export function RsvpDemo() {
  const [n, setN] = useState(0); const { yes, no, pending } = SAMPLE.rsvp
  return <div className="sheet"><h3>Answer an RSVP</h3><table className="ledger"><tbody><tr><th scope="row">Invited</th><td>{SAMPLE.guests}</td></tr><tr><th scope="row">Coming</th><td>{yes + n}</td></tr><tr><th scope="row">Not coming</th><td>{no}</td></tr><tr><th scope="row">No answer yet</th><td>{pending - n}</td></tr><tr className="sum"><th scope="row">Meals to order</th><td aria-live="polite">{yes + n}</td></tr></tbody></table>
    <div className="row" style={{ marginTop: 14 }}><button className="btn alt" disabled={n >= pending} onClick={() => setN(n + 1)}>One more says yes</button>{n > 0 && <button className="link" onClick={() => setN(0)}>Start over</button>}</div><Example /></div>
}
const BRIEFS = {
  Photographer: { file: 'sample-photographer.pdf', start: '1:00 PM: Portraits at River path', rows: [['1:00 PM', 'Portraits', 'River path'], ['2:30 PM', 'Family photos', 'Garden'], ['3:30 PM', 'Ceremony', 'Garden'], ['6:30 PM', 'Toasts', 'Main hall']] },
  'Cleanup lead': { file: 'sample-cleanup.pdf', start: '3:30 PM: Ceremony at Garden', rows: [['9:30 PM', 'Pack up and load cars', 'Main hall'], ['Gifts', 'Car 2', 'Parents\' house'], ['Signs', 'Bin 2', 'Home'], ['Card box', 'No one yet', 'Parents\' house']] },
  'Catering lead': { file: 'sample-catering.pdf', start: '2:00 PM: Kitchen setup at Mill House kitchen', rows: [['2:00 PM', 'Kitchen setup', 'Mill House kitchen'], ['4:00 PM', 'Drinks and snacks', 'Terrace'], ['5:00 PM', 'Dinner', 'Main hall'], ['Meals', '96 confirmed', '']] },
}
export function BriefDemo() {
  const [r, setR] = useState<keyof typeof BRIEFS>('Photographer'); const [rain, setRain] = useState(false); const b = BRIEFS[r]; const m = (p: string) => (rain ? ({ Garden: 'Indoor hall', 'River path': 'Covered porch', Terrace: 'Library' } as Record<string, string>)[p] ?? p : p)
  return <div className="sheet"><h3>Pick a helper</h3><div className="chips" role="group" aria-label="Helper">{(Object.keys(BRIEFS) as (keyof typeof BRIEFS)[]).map((k) => <button key={k} className="chip" aria-pressed={k === r} onClick={() => setR(k)}>{k}</button>)}</div>
    <label className="tick"><input type="checkbox" checked={rain} onChange={() => setRain(!rain)} />Switch to the rain plan</label><p className="note" aria-live="polite"><strong>Start here.</strong> {rain ? b.start.replace(/(River path|Garden|Terrace)$/, (x) => m(x)) : b.start}</p>
    <table className="ledger"><tbody>{b.rows.map((x) => <tr key={x.join()}><th scope="row">{x[0]}</th><td style={{ textAlign: 'left', whiteSpace: 'normal', fontWeight: 500 }}>{x[1]}</td><td style={{ whiteSpace: 'normal' }}>{m(x[2])}</td></tr>)}</tbody></table>
    <p style={{ marginTop: 14 }}><a href={`/plan/${b.file}`} download>Download this sample (PDF)</a></p><Example /></div>
}
