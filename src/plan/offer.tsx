// The couple's own free-budget numbers beside the paid planner. Never says "over budget" unless their average really is.
import { dollars, PICK_LABEL, span, verdict, type Summary } from './budget'

export function pitch(s: Summary | null): { title: [string, string]; text: string } {
  const v = s ? verdict(s) : null
  if (v?.kind === 'under' || v?.kind === 'close') return { title: ['You have a budget.', 'Now keep it.'], text: 'Get a personalized plan to compare vendors, catch surprise fees before you sign and book each vendor with confidence.' }
  return { title: ['Your dream wedding doesn’t have to', 'break your budget.'], text: 'Get a personalized plan to compare vendors, uncover hidden expenses and find ways to bring your wedding within budget.' }
}
/** A made-up couple, always labeled as an example. */
const Example = () => <><p className="hint">Example</p><table className="ledger"><tbody><tr><th scope="row">Estimated wedding cost</th><td>$24,750</td></tr><tr><th scope="row">Wedding budget</th><td>$20,000</td></tr><tr className="sum"><th scope="row">Over budget by about</th><td>$4,750</td></tr></tbody></table><p style={{ margin: '14px 0 0' }}>Your plan shows your own numbers, from your town and guest count.</p></>
export function Numbers({ s, detail }: { s: Summary | null; detail?: boolean }) {
  if (!s) return <Example />
  const v = verdict(s), n = s.total.counted, all = s.rows.length, rest = s.rows.filter((r) => !r.range).map((r) => PICK_LABEL[r.category].toLowerCase())
  if (!n) return <p style={{ margin: 0 }}>None of the vendors we found near {s.town} post prices. Your plan starts with their contact details and a message that asks each one for a full quote.</p>
  return <><table className="ledger"><tbody>
    {detail && s.rows.map((r) => <tr key={r.category}><th scope="row">{PICK_LABEL[r.category]}<br /><span className="hint">{r.range ? (r.range.priced === 1 ? 'From the only posted price' : `Average of ${r.range.priced} posted prices`) : r.found ? 'No posted prices found' : 'No vendors found'}</span></th><td>{r.range ? `${dollars(r.range.mean)}` : '–'}</td></tr>)}
    <tr className={s.budget === null ? 'sum' : undefined}><th scope="row">{n < all ? `Estimated cost for ${n} of ${all} things` : 'Estimated cost'}</th><td>{dollars(s.total.mean)}</td></tr>
    {s.budget !== null && <><tr><th scope="row">Your wedding budget</th><td>{dollars(s.budget)}</td></tr><tr className="sum"><th scope="row">{v.kind === 'over' ? 'Over budget by about' : 'Left for everything else'}</th><td>{dollars(v.by)}</td></tr></>}
  </tbody></table>
    <p className="hint" style={{ margin: '12px 0 0' }}>Likely range {span(s.total)} for {s.guests} guests near {s.town}, {s.state}. These come from posted prices, not quotes.{rest.length ? ` There was no price for ${rest.join(', ')}, so the full cost will be higher.` : ''}{v.kind === 'close' ? ' The top of that range is over your budget.' : ''}</p></>
}
