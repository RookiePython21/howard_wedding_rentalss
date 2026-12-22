import test from 'node:test'
import assert from 'node:assert/strict'
import { allocate, applyBps, calculate, fixed, guestScenarios, ILLUSTRATIVE_SHARES, PUBLISHED_RATES, resolveRate, tablesFor, type Line, type Plan, type Rate } from '../../src/plan/engine.js'
import { assumptions, draftToPlan, newDraft, parseDraft, pasteRows, rebudget, snapshot } from '../../src/plan/draft.js'
import { SAMPLE, sampleDraft } from '../../src/plan/sample.js'
import { buyLabel, creditLine, quoteFor, TIER_ORDER } from '../../src/plan/catalog.js'
import { buildReportPdf } from '../../src/plan/report.js'

const line = (o: Partial<Line>): Line => ({ id: 'x', category: 'catering', label: 'x', unit: 'flat', rate: fixed(0), status: 'estimated', inclusion: 'excluded', source: 't', ...o })
const plan = (lines: Line[], o: Partial<Plan> = {}): Plan => ({ guests: 100, seatsPerTable: 8, targetCents: null, lines, fees: [], taxBps: 0, contingencyBps: 0, tipsCents: 0, depositsPaidCents: 0, ...o })

test('catalog: every upgrade path charges the difference', () => {
  assert.deepEqual(TIER_ORDER.map((t) => quoteFor(t, null).dueCents), [900, 4900, 6900])
  assert.equal(quoteFor('planner', 'venue').dueCents, 4000); assert.equal(quoteFor('complete', 'venue').dueCents, 6000); assert.equal(quoteFor('complete', 'planner').dueCents, 2000)
  assert.ok(quoteFor('venue', 'planner').owned); assert.equal(quoteFor('venue', 'complete').dueCents, 0)
  assert.equal(creditLine(quoteFor('planner', 'venue')), 'You paid $9 · $40 remaining · $49 total'); assert.equal(buyLabel(quoteFor('planner', 'planner')), 'Open my files')
})
test('A2: 20 more dinners at $75 is $1,500, and $0 when one minimum covers both', () => {
  const p = plan([line({ unit: 'per_person', rate: fixed(7500) })])
  assert.equal(guestScenarios(p, [20])[0].deltaCents, 150000)
  const m = plan([line({ unit: 'per_person', rate: fixed(7500), minimumCents: 1_000_000 })])
  assert.equal(guestScenarios(m, [20])[0].deltaCents, 0); assert.deepEqual(guestScenarios(m, [20])[0].unchanged, ['x'])
  const cross = plan([line({ unit: 'per_person', rate: fixed(7500), minimumCents: 800_000 })]) // 7,500 → min 8,000; 9,000 clears it
  assert.equal(calculate(cross).lines[0].shortfall.base, 50000); assert.equal(guestScenarios(cross, [20])[0].deltaCents, 100000)
})
test('scenarios clamp at zero guests and recount tables', () => {
  assert.equal(guestScenarios(plan([line({ unit: 'per_person', rate: fixed(100) })], { guests: 10 }), [-20])[0].guests, 0)
  assert.equal(tablesFor(121, 8), 16); assert.equal(tablesFor(120, 8), 15); assert.equal(tablesFor(0, 8), 0)
})
test('fees apply once to their base, tax only to confirmed lines, deposits never lower the cost', () => {
  const p = plan([line({ id: 'a', rate: fixed(100_00) }), line({ id: 'b', rate: fixed(50_00), taxable: true })], { fees: [{ id: 'svc', label: 'Service', bps: 2000, eligible: ['a', 'a'] }], taxBps: 1000, depositsPaidCents: 30_00 })
  const r = calculate(p); assert.equal(r.fees.base, 20_00); assert.equal(r.tax.base, 5_00); assert.equal(r.total.base, 175_00); assert.equal(r.owedCents, 145_00)
})
test('unknowns are never zero, included items never double count', () => {
  const r = calculate(plan([line({ id: 'u', rate: null }), line({ id: 'i', inclusion: 'included', rate: fixed(500) }), line({ id: 'k', rate: fixed(700) })]))
  assert.equal(r.lines[0].amount, null); assert.equal(r.complete, false); assert.deepEqual(r.missing, ['u']); assert.equal(r.total.base, 700)
})
test('hourly, per table and rounding', () => {
  const r = calculate(plan([line({ id: 'h', unit: 'hourly', hours: 2.5, rate: fixed(15001) }), line({ id: 't', unit: 'per_table', rate: fixed(1500) })]))
  assert.equal(r.lines[0].amount!.base, 37503); assert.equal(r.lines[1].amount!.base, 13 * 1500); assert.equal(applyBps(105, 1000), 11)
})
test('rejects negatives, bad percentages and inverted ranges', () => {
  assert.throws(() => calculate(plan([line({ rate: fixed(-1) })]))); assert.throws(() => calculate(plan([line({ rate: { low: 5, base: 3, high: 9 } })])))
  assert.throws(() => calculate(plan([], { taxBps: 10001 }))); assert.throws(() => calculate(plan([], { guests: -1 }))); assert.throws(() => calculate(plan([], { seatsPerTable: 0 })))
  assert.equal(calculate(plan([])).total.base, 0)
})
test('allocation is exact and rejects shares that do not total 100%', () => {
  assert.equal(Object.values(ILLUSTRATIVE_SHARES).reduce((a, b) => a + b), 10000)
  for (const n of [0, 1, 99999, 2500001]) assert.equal(Object.values(allocate(n, ILLUSTRATIVE_SHARES)).reduce((a, b) => a + b), n)
  assert.throws(() => allocate(100, { a: 9999 }))
})
test('rates: nothing published, fallback order works, unapproved rows are ignored', () => {
  assert.equal(PUBLISHED_RATES.length, 0)
  const mk = (level: any, code: string, ok = true): Rate => ({ key: level, category: 'venue', unit: 'flat', range: fixed(1), geography: { level, code }, sourceName: 's', sourceUrl: 'https://x', license: 'l', publicationApproved: ok, observedFrom: '', observedTo: '', sampleContext: '', lastReviewed: '', includes: [] })
  const all = [mk('national', 'US'), mk('state', 'KY'), mk('local', '423')]
  assert.equal(resolveRate(all, 'venue', { local: '423', state: 'KY' })!.key, 'local'); assert.equal(resolveRate(all, 'venue', { local: '999', state: 'KY' })!.key, 'state')
  assert.equal(resolveRate(all, 'venue', {})!.key, 'national'); assert.equal(resolveRate([mk('national', 'US', false)], 'venue', {}), null)
})
test('sample wedding reconciles: $26,200 against $25,000 is $1,200 over', () => {
  const d = sampleDraft(); const r = calculate(draftToPlan(d))
  assert.equal(r.total.base, SAMPLE.forecastCents); assert.equal(r.gapCents, SAMPLE.gapCents)
  assert.equal(guestScenarios(draftToPlan(d), [-20])[0].deltaCents, -150000)
  assert.equal(SAMPLE.venueA.baseCents + SAMPLE.venueA.extras.reduce((s, x) => s + x[1], 0), SAMPLE.venueA.totalCents)
  assert.equal(SAMPLE.rsvp.yes + SAMPLE.rsvp.no + SAMPLE.rsvp.pending, SAMPLE.guests)
})
test('budget changes never move locked or must-have lines', () => {
  const d = newDraft({ guests: 80, budgetCents: 2_000_000 }); d.mustHaves = ['photography']; d.categories.venue.locked = true
  const n = rebudget(d, 1_500_000)
  assert.equal(n.categories.photography.targetCents, d.categories.photography.targetCents); assert.equal(n.categories.venue.targetCents, d.categories.venue.targetCents)
  assert.equal(calculate(draftToPlan(n)).total.base, 1_500_000)
})
test('draft: placeholders are disclosed, round trips, hostile input is refused or cleaned', () => {
  assert.match(assumptions(newDraft()).join(' '), /placeholder/)
  const d = sampleDraft(); assert.deepEqual(parseDraft(JSON.parse(JSON.stringify(d))), d)
  assert.equal(parseDraft({ version: 1, guests: -5, budgetCents: 1 }), null); assert.equal(parseDraft({ version: 9 }), null); assert.equal(parseDraft('x'), null)
  assert.equal(parseDraft({ ...d, place: '<img src=x>' })!.place.includes('<'), false)
  assert.equal(snapshot(d).categories.find((c) => c.id === 'catering')!.quoteCents, 900000); assert.equal(pasteRows(d).split('\n').length, 17)
})
test('report PDF is two pages for sample, empty and very large drafts', () => {
  const big = newDraft({ guests: 5000, budgetCents: 999_999_999 })
  for (const d of [sampleDraft(), newDraft(), big]) { const s = Buffer.from(buildReportPdf(d)).toString('latin1'); assert.equal((s.match(/\/Type \/Page\b(?!s)/g) ?? []).length, 2) }
})
