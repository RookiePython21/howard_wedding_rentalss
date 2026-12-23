// The free two-page report. Real, selectable text; US Letter. Runs in the browser and on the server.
import { jsPDF } from 'jspdf'
import { usd } from './catalog.js'
import { calculate, CATEGORY_LABEL, feeQuestions, guestScenarios, quoteRequest } from './engine.js'
import { assumptions, draftToPlan, unpriced, type Draft } from './draft.js'

const INK: [number, number, number] = [44, 31, 14], WINE: [number, number, number] = [125, 90, 31], SOFT: [number, number, number] = [107, 87, 68]

export function buildReportPdf(d: Draft, opts: { example?: boolean } = {}): Uint8Array {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' })
  const plan = draftToPlan(d), r = calculate(plan)
  const L = 54, R = 558
  let y = 60
  const t = (s: string, x: number, size = 10.5, o: { bold?: boolean; serif?: boolean; color?: [number, number, number]; right?: boolean; w?: number } = {}) => {
    doc.setFont(o.serif ? 'times' : 'helvetica', o.bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...(o.color ?? INK))
    const lines = o.w ? (doc.splitTextToSize(s, o.w) as string[]) : [s]
    doc.text(lines, x, y, { align: o.right ? 'right' : 'left', lineHeightFactor: 1.35 })
    return lines.length * size * 1.35
  }
  const rule = () => { doc.setDrawColor(201, 169, 110); doc.setLineWidth(0.7); doc.line(L, y, R, y); y += 18 }
  const h = (s: string) => { y += 8; y += t(s, L, 15, { serif: true, bold: true }) + 2 }
  const row = (a: string, b: string, bold = false) => { t(a, L, 10.5, { bold, w: 380 }); t(b, R, 10.5, { bold, right: true }); y += 17 }

  const band = () => { doc.setFillColor(...INK); doc.rect(0, 0, 612, 34, 'F'); doc.setFillColor(201, 169, 110); doc.rect(0, 34, 612, 2, 'F'); const was = y; y = 22; t('Howard Wedding Rentals', L, 12, { serif: true, color: [230, 203, 149] }); y = was }
  band(); if (opts.example) t('Example with made-up numbers', R, 9.5, { color: WINE, bold: true, right: true })
  y += 34; t('Your wedding budget at a glance', L, 25, { serif: true, bold: true }); y += 26
  const next = unpriced(d), counted = r.lines.filter((l) => l.counted).length
  y += t(`${d.guests} guests${d.guestsAssumed ? ' (placeholder)' : ''}. ${!counted ? 'No prices in yet.' : `${counted} ${counted === 1 ? 'price' : 'prices'} in${next.length ? `, ${next.length} still to get` : ''}.`} Every amount is one you entered.`, L, 10.5, { color: SOFT, w: 500 })
  y += 6; rule()
  row(r.complete ? 'Projected cost' : 'Added up so far', usd(r.total.base), true)
  if (r.total.low !== r.total.high) row('Range from your own low and high prices', `${usd(r.total.low)} to ${usd(r.total.high)}`)
  row(`Your budget${d.budgetAssumed ? ' (placeholder)' : ''}`, usd(d.budgetCents))
  const gap = r.gapCents ?? 0
  row(gap > 0 ? 'Over budget by' : gap < 0 ? 'Still open' : 'Difference', usd(Math.abs(gap)), true)
  h('If the guest list changes')
  const perGuest = plan.lines.some((l, i) => l.unit === 'per_person' && r.lines[i].counted)
  if (perGuest) for (const s of guestScenarios(plan)) row(`${s.guests} guests`, `${usd(s.totalCents)}  (${s.deltaCents === 0 ? 'no change' : (s.deltaCents > 0 ? '+' : '-') + usd(Math.abs(s.deltaCents))})`)
  y += t(perGuest ? 'Only prices you entered per guest move with the guest list. A food or bar minimum can hold the cost still.' : 'Add a price per guest, such as catering, and this shows 20 guests more and 20 fewer.', L, 9, { color: SOFT, w: 500 })
  const shown = plan.lines.map((l, i) => ({ l, a: r.lines[i].amount?.base ?? null })).filter((x) => x.l.inclusion !== 'inapplicable')
  const big = shown.filter((x) => x.a !== null && x.l.inclusion !== 'included').sort((a, b) => b.a! - a.a!).slice(0, 3)
  if (big.length) { h(big.length === 3 ? 'Your biggest three' : 'Your prices so far'); big.forEach((x) => row(x.l.label, usd(x.a!))) }
  if (next.length) { h('Get these prices next'); next.slice(0, 3).forEach((id) => row(CATEGORY_LABEL[id], 'No price yet')) }
  if (d.mustHaves.length) { h('Your must-haves'); y += t(`${d.mustHaves.map((m) => CATEGORY_LABEL[m]).join(' and ')}. Protect these when you trade things off.`, L, 10.5, { w: 500 }) }
  h('Next three steps')
  const q = feeQuestions(d.fees)
  const steps = [q.length ? `Ask the venue: ${q[0].question}` : 'Get the venue price in writing, with every fee listed.', 'Send the message on page two to at least two venues, so the prices match up.', 'Add each real quote to your dashboard as it arrives.']
  steps.forEach((s, i) => { y += t(`${i + 1}. ${s}`, L, 10.5, { w: 500 }) + 3 })

  doc.addPage(); band(); y = 66
  t('The details', L, 21, { serif: true, bold: true }); y += 18; rule()
  shown.forEach(({ l, a }) => { t(l.label, L, 9.5); t(l.inclusion === 'included' ? 'Included elsewhere' : l.status === 'booked' ? `${l.source}, booked` : l.source, 250, 9.5, { color: SOFT }); t(l.inclusion === 'included' ? '-' : a === null ? '-' : usd(a), R, 9.5, { right: true }); y += 14.5 })
  if (r.fees.base) row('Service charge', usd(r.fees.base)); if (r.tax.base) row('Sales tax on items you marked taxable', usd(r.tax.base)); if (r.contingency.base) row('Cushion', usd(r.contingency.base))
  y += 4; row(r.complete ? 'Total' : 'Added up so far', usd(r.total.base), true)
  h('Good to know'); assumptions(d).forEach((s) => { y += t(`- ${s}`, L, 9.5, { w: 500 }) + 1 })
  h('Still to ask the venue')
  if (!q.length) y += t('You have an answer for every fee on our list.', L, 9.5)
  q.forEach((f) => { y += t(`[  ]  ${f.question}`, L, 9.5, { w: 500 }) + 1 })
  h('A message you can send'); y += t(`"${quoteRequest(d.guests)}"`, L, 10.5, { serif: true, w: 500 })
  for (const p of [1, 2]) { doc.setPage(p); y = 758; t('A planning aid from your own numbers. Not a quote. www.howardweddingrentals.com/plan/cost', L, 8.5, { color: SOFT }); t(`${p} of 2`, R, 8.5, { color: SOFT, right: true }) }
  return new Uint8Array(doc.output('arraybuffer'))
}
