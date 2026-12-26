import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { budgetRow, summarize, verdict, type BudgetResult, type Pick, type Vendor } from '../../src/plan/budget.js'
import { addResult, applyScenario, balance, bills, blankOption, book, calendar, estimateOf, fit, guestMath, ideas, message, newWorkspace, optionCost, paidOf, parseWorkspace, sameAsFree, scenarioTotal, suggest, timeline, totals, withSuggested, type Option, type Workspace } from '../../src/plan/workspace.js'
import { samplePlan } from '../../src/plan/samplePlan.js'

const data = JSON.parse(readFileSync('tests/plan/vendors.fixture.json', 'utf8')) as Record<string, Vendor[]>
const T = '2026-12-24'
const result = (o: Partial<BudgetResult> = {}): BudgetResult => ({ town: 'Springfield', state: 'KY', guests: 100, checkedOn: T, budgetCents: 5000_00, rows: (['caterers', 'photographers', 'djs'] as Pick[]).map((category) => ({ category, vendors: data[category] })), ...o })
const opt = (cat: string, id: string, p: Partial<Option>): Option => ({ ...blankOption(cat), id, name: id, fees: [], ...p })
const plan = (options: Option[], o: Partial<Workspace> = {}): Workspace => ({ ...newWorkspace({ today: T, guests: 100, categories: [...new Set(options.map((x) => x.cat))] as Pick[] }), options, ...o })

test('the free budget moves in with the same numbers, once', () => {
  const r = result(), w = addResult(newWorkspace({ today: T, town: 'Springfield', state: 'KY', guests: 100, categories: ['caterers', 'photographers', 'djs'] }), r, 'b1')
  for (const c of ['caterers', 'photographers', 'djs'] as Pick[]) { assert.equal(estimateOf(w, c).cents, budgetRow(data[c], 100)!.mean * 100, c); assert.equal(sameAsFree(r, c), estimateOf(w, c).cents) }
  assert.equal(totals(w).estimated, summarize(r).total.mean * 100); assert.equal(w.budgetCents, 5000_00)
  assert.ok(w.options.every((o) => o.basis === 'posted' || o.priceCents === null)); assert.equal(w.options[0].checkedOn, T)
  assert.equal(addResult(w, r, 'b1'), w); assert.equal(addResult(w, r, 'b2').options.length, w.options.length, 'the same vendors are not added twice')
  const mine = { ...w, options: w.options.map((o, i) => (i ? o : { ...o, priceCents: 1, basis: 'quoted' as const })) }; assert.equal(addResult(mine, r, 'b3').options[0].priceCents, 1, 'their own edits stay')
})
test('verdict: over only when the average is over; no budget or no prices means no claim', () => {
  const s = (b: number | null) => verdict(summarize(result({ budgetCents: b === null ? null : b * 100 }))), mean = summarize(result()).total.mean, high = summarize(result()).total.high
  assert.deepEqual(s(mean - 500), { kind: 'over', by: 500 }); assert.deepEqual(s(mean), { kind: 'close', by: 0 }); assert.equal(s(high).kind, 'under'); assert.equal(s(null).kind, 'unknown')
  assert.equal(verdict(summarize(result({ rows: [{ category: 'venues', vendors: [] }] }))).kind, 'unknown')
})
test('full cost: ranges, guests, minimums, dollar and percent fees; unknown fees are named, never $0 in silence', () => {
  const o = opt('caterers', 'a', { perGuest: true, priceCents: 20_00, highCents: 30_00, fees: [{ id: 'delivery', state: 'extra', pct: false, value: 100_00 }, { id: 'service', state: 'extra', pct: true, value: 2000 }, { id: 'tax', state: 'unknown', pct: true, value: null }, { id: 'setup', state: 'extra', pct: false, value: null }, { id: 'teardown', state: 'included', pct: false, value: 999_00 }] })
  assert.deepEqual(optionCost(o, 100), { base: 2500_00, fees: 600_00, total: 3100_00, unknown: ['Sales tax', 'Setup'], atMinimum: false })
  const m = optionCost({ ...o, minimumCents: 4000_00 }, 100); assert.equal(m.base, 4000_00); assert.equal(m.total, 4900_00); assert.ok(m.atMinimum)
  assert.equal(optionCost({ ...o, priceCents: null }, 100).total, null)
})
test('estimate order: booked, top pick, average. Ruled out vendors do not count, but money paid to them does', () => {
  const a = opt('djs', 'a', { priceCents: 1000_00 }), b = opt('djs', 'b', { priceCents: 2000_00 }), pay = [{ id: 'p', label: 'Deposit', due: '', cents: 200_00, paidOn: T }]
  assert.deepEqual([estimateOf(plan([a, b]), 'djs').cents, estimateOf(plan([a, b]), 'djs').from], [1500_00, 'average'])
  assert.equal(estimateOf(plan([a, { ...b, status: 'chosen' }]), 'djs').cents, 2000_00); assert.equal(estimateOf(plan([{ ...a, status: 'booked' }, { ...b, status: 'chosen' }]), 'djs').cents, 1000_00)
  const w = plan([a, { ...b, status: 'out', payments: pay }]); assert.equal(estimateOf(w, 'djs').cents, 1000_00); assert.equal(paidOf(w, 'djs'), 200_00); assert.equal(totals(w).paid, 200_00)
  assert.equal(totals(plan([opt('djs', 'x', {})])).missing[0].id, 'djs')
})
test('suggested amounts: flexible is trimmed first, must-haves stay whole, never below the cheapest vendor', () => {
  const two = (c: string) => [opt(c, `${c}1`, { priceCents: 1000_00 }), opt(c, `${c}2`, { priceCents: 3000_00 })], w0 = plan([...two('venues'), ...two('djs'), ...two('florists')])
  const w = { ...w0, cats: w0.cats.map((c) => ({ ...c, priority: c.id === 'venues' ? 'must' as const : c.id === 'djs' ? 'flexible' as const : 'nice' as const })) }
  const at = (budgetCents: number) => suggest({ ...w, budgetCents })
  assert.deepEqual(at(9000_00).alloc, { venues: 2000_00, djs: 2000_00, florists: 2000_00 }); assert.deepEqual(at(5500_00).alloc, { venues: 2000_00, djs: 1500_00, florists: 2000_00 })
  assert.deepEqual(at(4500_00).alloc, { venues: 2000_00, djs: 1000_00, florists: 1500_00 }); assert.deepEqual([at(3000_00).alloc.venues, at(3000_00).short], [2000_00, 1000_00])
  for (const b of [5432_10, 4321_00]) assert.ok(Object.values(at(b).alloc).reduce<number>((s, n) => s + n!, 0) <= b)
})
test('ways to save: real cheaper vendors with what is given up; must-haves and booked vendors are left alone', () => {
  const w = samplePlan(), list = ideas(w); assert.equal(list[0].cat.priority, 'flexible'); assert.equal(list.at(-1)!.cat.id, 'photographers')
  for (const i of list) { assert.equal(i.saves, estimateOf(w, i.cat.id).cents! - optionCost(i.option, w.guests).total!); assert.ok(i.tradeoffs.length) }
  const s = fit(w); assert.ok(totals(w).estimated > w.budgetCents!); assert.ok(scenarioTotal(w, s) <= w.budgetCents!); assert.ok(!('photographers' in s.picks))
  const n = applyScenario(w, s); assert.equal(totals(n).estimated, scenarioTotal(w, s), 'using a version gives the total it showed')
  assert.ok(ideas(book(w, 'd1')).every((i) => i.cat.id !== 'djs')); assert.equal(scenarioTotal(w, { ...s, picks: { djs: 'drop' } }), totals(w).estimated - 1600_00)
})
test('offer page: the sentence about the two caterers is true', () => {
  const w = samplePlan(), at = (id: string) => w.options.find((o) => o.id === id)!, page = readFileSync('src/plan/pages/BudgetPlanner.tsx', 'utf8')
  const less = (at('c2').priceCents! - at('c1').priceCents!) / 100, more = Math.round((optionCost(at('c1'), w.guests).total! - optionCost(at('c2'), w.guests).total!) / 100)
  assert.ok(page.includes(`${at('c1').name} quotes $${less} less per guest than ${at('c2').name}. Once its fees are in, it costs $${more} more.`))
})
test('guest count: only per-guest money moves; minimums and capacity are called out', () => {
  const w = plan([opt('caterers', 'food', { perGuest: true, priceCents: 50_00, minimumCents: 4000_00, status: 'chosen' }), opt('venues', 'barn', { priceCents: 3000_00, capacity: 110, status: 'chosen' })])
  const up = guestMath(w, 120); assert.deepEqual([up.delta, up.eachExtra, up.fixed, up.moving], [1000_00, 50_00, 3000_00, 6000_00]); assert.match(up.notes[0], /holds 110.*10 fewer/)
  const down = guestMath(w, 60); assert.equal(down.then, 7000_00); assert.equal(down.eachExtra, 0); assert.match(down.notes[0], /minimum/)
})
test('booking starts the payment list; bills sort and flag by date', () => {
  let w = book(plan([opt('venues', 'v', { priceCents: 5000_00, depositCents: 1000_00 })]), 'v'); const o = () => w.options[0]
  assert.deepEqual(o().payments.map((p) => [p.label, p.cents, p.due]), [['Deposit', 1000_00, ''], ['Balance', 4000_00, '']]); assert.equal(totals(w).committed, 5000_00)
  w = { ...w, options: [{ ...o(), payments: [{ ...o().payments[0], paidOn: T }, { ...o().payments[1], due: '2026-12-30' }] }] }
  assert.deepEqual(balance(o(), 100), { total: 5000_00, paid: 1000_00, owed: 4000_00, unlisted: 0 }); assert.deepEqual(bills(w, T).map((b) => b.state), ['soon', 'paid']); assert.equal(bills(w, '2027-01-01')[0].state, 'late')
  assert.equal(totals(w).estimated, 5000_00, 'a payment never makes the wedding look cheaper')
})
test('timeline: fits the time there is, booked things are done, edits stick', () => {
  const long = timeline(plan([opt('venues', 'v', {})], { date: '2028-06-10' }), T); assert.equal(long.find((t) => t.id === 'book-venues')!.due, '2027-06-11')
  const w = plan([opt('venues', 'v', { priceCents: 1 }), opt('djs', 'd', {})], { date: '2027-03-01' }), short = timeline(w, T)
  assert.ok(short.every((t) => t.due > T && t.due <= '2027-03-01' && !t.late), 'a short engagement does not start out late')
  assert.ok(timeline(book(w, 'v'), T).find((t) => t.id === 'book-venues')!.done); assert.equal(timeline({ ...w, edits: { 'book-djs': { due: '2026-01-01' } } }, T)[0].late, true)
  assert.ok(timeline({ ...w, date: '' }, T).every((t) => t.due === '')); const ics = calendar(book({ ...w, options: [{ ...w.options[0], name: 'A; B, C\nX' }] }, 'v'), T); assert.match(ics, /SUMMARY:Book: DJ/); assert.doesNotMatch(ics, /[^\r]\n/)
})
test('messages use the plan and never leak the budget unless asked', () => {
  const w = withSuggested({ ...plan([opt('caterers', 'Food Co', { perGuest: true, priceCents: 20_00, fees: [{ id: 'delivery', state: 'unknown', pct: false, value: null }] })]), town: 'Springfield', date: '2027-10-09' }), o = w.options[0]
  for (const k of ['quote', 'fees', 'flex', 'follow', 'no'] as const) { const m = message(k, w, o, false); assert.doesNotMatch(m.subject + m.body, /undefined|null|NaN|\$2,000/); assert.match(m.body, /Food Co/) }
  assert.match(message('quote', w, o, true).body, /\$2,000 set aside/); assert.match(message('fees', w, o, false).body, /- Delivery or travel/); assert.match(message('quote', w, o, false).body, /October 9, 2027/)
})
test('anything from outside is rebuilt: hostile and broken plans', () => {
  for (const v of [null, [], 'x', {}, { version: 1 }, { version: 1, guests: 0, cats: [] }, { version: 2, guests: 10, cats: [] }]) assert.equal(parseWorkspace(v), null)
  const w = samplePlan(); assert.deepEqual(parseWorkspace(JSON.parse(JSON.stringify(w))), w, 'a good plan survives untouched')
  const bad = parseWorkspace({ ...w, evil: 1, town: '<b>', state: 'ZZ', budgetCents: -5, cats: [...w.cats, { id: 'own-a', label: 'Band', on: true }, { id: 'own-a', label: 'Copy' }, { id: '__proto__' }], options: [{ ...w.options[0], website: 'javascript:alert(1)', priceCents: 1e99, status: 'hacked', capacity: 1.5, payments: [{ cents: 'x', due: '2027-13-45' }] }, { cat: 'nope' }, { ...w.options[0] }], edits: { __proto__: { done: true } }, tasks: Array(500).fill({ label: 'x' }) })!
  assert.ok(!('evil' in bad)); assert.deepEqual([bad.town, bad.state, bad.budgetCents], ['', '', null]); assert.equal(bad.cats.length, 10); assert.equal(bad.options.length, 2); assert.notEqual(bad.options[0].id, bad.options[1].id)
  const o = bad.options[0]; assert.deepEqual([o.website, o.priceCents, o.status, o.capacity, o.payments[0].cents, o.payments[0].due], ['', null, 'open', null, 0, '']); assert.equal(bad.tasks.length, 80)
})
test('the picture on the $27 page: only flexible things change, and it ends inside the budget', async () => {
  const { sampleResult } = await import('../../src/plan/result.js'), r = sampleResult()
  assert.deepEqual(Object.keys(r.saves).sort(), ['djs', 'florists']); assert.ok(r.over > 0 && r.left > 0); assert.equal(r.before - r.after, r.saves.djs + r.saves.florists); assert.equal(Math.round((r.cheap - r.fair) / 100), 593)
})
