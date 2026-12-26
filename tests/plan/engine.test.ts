import test from 'node:test'
import assert from 'node:assert/strict'
import { applyBps, calculate, fixed, guestScenarios, PUBLISHED_RATES, resolveRate, tablesFor, type Line, type Plan, type Rate } from '../../src/plan/engine.js'
import { assumptions, draftToPlan, newDraft, parseDraft, pasteRows, snapshot, unpriced } from '../../src/plan/draft.js'
import { SAMPLE, sampleDraft } from '../../src/plan/sample.js'
import { buyLabel, creditLine, quoteFor, TIER_ORDER } from '../../src/plan/catalog.js'
import { buildReportPdf } from '../../src/plan/report.js'

const line = (o: Partial<Line>): Line => ({ id: 'x', category: 'catering', label: 'x', unit: 'flat', rate: fixed(0), status: 'estimated', inclusion: 'excluded', source: 't', ...o })
const plan = (lines: Line[], o: Partial<Plan> = {}): Plan => ({ guests: 100, seatsPerTable: 8, targetCents: null, lines, fees: [], taxBps: 0, contingencyBps: 0, tipsCents: 0, depositsPaidCents: 0, ...o })

test('catalog: every upgrade path charges the difference', () => {
  assert.deepEqual(TIER_ORDER.map((t) => quoteFor(t, null).dueCents), [900, 2700, 4900, 6900, 7900]); assert.deepEqual((['budget', 'venue', 'planner', 'complete'] as const).map((t) => quoteFor('website', t).dueCents), [5200, 7000, 3000, 1000])
  assert.equal(quoteFor('planner', 'venue').dueCents, 4000); assert.equal(quoteFor('complete', 'venue').dueCents, 6000); assert.equal(quoteFor('complete', 'planner').dueCents, 2000)
  assert.equal(quoteFor('budget', 'venue').dueCents, 1800); assert.equal(quoteFor('planner', 'budget').dueCents, 2200); assert.equal(quoteFor('complete', 'budget').dueCents, 4200)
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
test('a new report never invents an amount, whatever the budget and must-haves', () => {
  for (const budgetCents of [0, 1_000_000, 2_500_000, 999_999_999]) {
    const d = newDraft({ guests: 100, budgetCents }); d.mustHaves = ['photography']
    assert.ok(Object.values(d.categories).every((c) => c.targetCents === null && c.quoteCents === null))
    const r = calculate(draftToPlan(d)); assert.equal(r.total.base, 0); assert.equal(r.complete, false)
    assert.equal(unpriced(d)[0], 'photography'); assert.equal(unpriced(d).length, 15)
    assert.equal(pasteRows(d).replace(/[\t\n0]/g, ''), '')
  }
})
test('old saved reports lose the made-up targets and keep quotes, bookings and choices', () => {
  const old: any = JSON.parse(JSON.stringify(newDraft({ guests: 100, budgetCents: 1_000_000 }))); old.version = 1; old.mustHaves = ['photography']
  for (const c of Object.values(old.categories) as any[]) c.targetCents = 90_000
  old.categories.venue.quoteCents = 350_000; old.categories.venue.booked = true; old.categories.photography.locked = true
  const d = parseDraft(old)!
  assert.ok(Object.values(d.categories).every((c) => c.targetCents === null)); assert.equal(d.version, 2)
  assert.equal(d.categories.venue.quoteCents, 350_000); assert.equal(d.categories.venue.booked, true); assert.deepEqual(d.mustHaves, ['photography'])
  d.categories.photography.targetCents = 250_000 // typed by the couple in the new version, so it stays
  assert.equal(parseDraft(JSON.parse(JSON.stringify(d)))!.categories.photography.targetCents, 250_000)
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

test('dashboard: map areas match the money, fill the space and never overlap; countdown counts calendar days', async () => {
  const { squarify, daysUntil } = await import('../../src/plan/treemap.js')
  for (const [v, w, h] of [[[9000, 5100, 2800, 2000, 1800, 1000], 810, 350], [[1], 300, 400], [[5, 5, 5, 5, 5, 5, 5], 318, 430]] as [number[], number, number][]) {
    const b = squarify(v, w, h), sum = v.reduce((a, c) => a + c, 0); assert.equal(b.length, v.length)
    b.forEach((x, i) => { assert.ok(Math.abs((x.w * x.h) / (w * h) - v[i] / sum) < 1e-9); assert.ok(x.x >= -1e-6 && x.y >= -1e-6 && x.x + x.w <= w + 1e-6 && x.y + x.h <= h + 1e-6)
      b.slice(0, i).forEach((y) => assert.ok(x.x + x.w <= y.x + 1e-6 || y.x + y.w <= x.x + 1e-6 || x.y + x.h <= y.y + 1e-6 || y.y + y.h <= x.y + 1e-6)) })
  }
  assert.deepEqual(squarify([], 100, 100), []); assert.deepEqual(squarify([1], 0, 0), [])
  const now = new Date(2027, 2, 13, 23, 30) // the night before US clocks change
  assert.equal(daysUntil('2027-03-15', now), 2); assert.equal(daysUntil('2027-03-13', now), 0); assert.equal(daysUntil('2027-03-12', now), -1); assert.equal(daysUntil('', now), null)
  assert.equal(parseDraft({ ...newDraft({ guests: 10, budgetCents: 100 }), date: '2027-06-12' })?.date, '2027-06-12')
  assert.equal(parseDraft({ ...newDraft({ guests: 10, budgetCents: 100 }), date: '<b>2027' })?.date, ''); assert.equal(parseDraft({ ...newDraft({ guests: 10, budgetCents: 100 }), date: '2027-19-45' })?.date, '')
})
