// The $27 product: one vendor for each thing, inside the couple's number.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setup } from './helpers.js'
import { backups, buildWedding, offerFor, offerOf, startPlan, swapTo, withKeep } from '../../src/plan/build.js'
import { addResult, message, optionCost, parseWorkspace, totals, type Workspace } from '../../src/plan/workspace.js'
import { say, sells } from '../../src/plan/gets.js'
import { cheaper } from '../../server/plan/localsearch.js'
import { used } from '../../server/plan/followups.js'
import { vendorCost, type BudgetResult, type Pick, type Vendor } from '../../src/plan/budget.js'

const v = (name: string, low: number | null, unit: Vendor['unit'] = 'flat', high: number | null = null): Vendor => ({ name, town: 'Springfield', state: 'KY', website: `https://${name.toLowerCase().replace(/\W/g, '')}.com/`, phone: '2705550100', price: low === null ? null : `From $${low}`, covers: null, pricePage: null, low, high, unit })
const result = (rows: Record<string, (number | null)[]>, budget: number | null, guests = 100): BudgetResult => ({ town: 'Springfield', state: 'KY', guests, checkedOn: '2026-12-26', budgetCents: budget === null ? null : budget * 100, date: '2027-10-09', rows: Object.entries(rows).map(([c, ps]) => ({ category: c as Pick, vendors: ps.map((p, i) => v(`${c} ${i}`, p, c === 'caterers' ? 'per_guest' : 'flat')) })) })
const FULL = { venues: [3000, 4500, 7000], caterers: [18, 30, 45], photographers: [1500, 2400, 3300], florists: [600, 1500, 2700] }
const chosen = (w: Workspace) => w.options.filter((o) => o.status === 'chosen')

test('one vendor for each thing, under the number, with room left for tax and fees', () => {
  const o = offerOf(result(FULL, 12000), ['photographers']), w = buildWedding(withKeep(startPlan(result(FULL, 12000), 'b', '2026-12-26'), ['photographers']))
  assert.equal(o.state, 'fits'); assert.equal(chosen(w).length, 4); assert.equal(totals(w).estimated, o.total); assert.ok(o.total <= 1080000)
  assert.equal(o.lines.find((l) => l.cat === 'photographers')!.cents, 240000, 'what they will not give up stays at a typical price'); assert.deepEqual(o.squeezed, []); assert.ok(o.saves > 0); assert.equal(o.backups, 4)
})
test('fits exactly when some mix of vendors fits, checked against every mix', () => {
  let seed = 7; const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n, cats = ['venues', 'caterers', 'photographers', 'djs', 'florists'] as Pick[]
  for (let i = 0; i < 400; i++) {
    const rows = Object.fromEntries(cats.slice(0, 2 + rnd(4)).map((c) => [c, Array.from({ length: 1 + rnd(4) }, () => (c === 'caterers' ? 8 + rnd(60) : 200 + rnd(6000)))])), budget = 1500 + rnd(20000), r = result(rows, budget), keep = cats.filter((c) => rows[c] && rnd(3) === 0), o = offerOf(r, keep)
    const sums = r.rows.reduce<number[]>((a, x) => a.flatMap((s) => x.vendors!.map((y) => s + vendorCost(y, 100)!)), [0]), best = Math.min(...sums)
    if (cats.slice(0, 2).every((c) => rows[c])) { assert.equal(o.state === 'fits', best <= budget, JSON.stringify({ rows, budget })); if (o.state === 'short') assert.equal(o.total, best * 100) }
    assert.ok(sums.some((s) => Math.round(s * 100) === o.total)); if (o.state === 'fits') assert.ok(o.total <= budget * 100)
    const w = buildWedding(withKeep(startPlan(r, 'b', '2026-12-26'), keep)); assert.equal(totals(w).estimated, o.total, 'the offer and the plan agree'); assert.deepEqual(chosen(parseWorkspace(JSON.parse(JSON.stringify(w)))!).map((x) => x.id), chosen(w).map((x) => x.id))
  }
})
test('no promise without the prices to back it', () => {
  assert.equal(offerOf(result({ ...FULL, venues: [null] }, 12000), []).state, 'thin'); assert.deepEqual(offerOf(result({ ...FULL, florists: [null] }, 12000), []).missing, ['Flowers']); assert.equal(offerOf(result({ ...FULL, florists: [null] }, 12000), []).state, 'fits')
  assert.equal(offerOf(result({ djs: [900] }, 12000), []).state, 'thin'); assert.equal(offerOf(result(FULL, null), []).state, 'nobudget')
  const s = offerOf(result(FULL, 6000), ['photographers']); assert.equal(s.state, 'short'); assert.equal(s.total, (3000 + 1800 + 1500 + 600) * 100); assert.equal(s.guestsThatFit, 50); assert.deepEqual(s.drop, ['Venue', 'Catering'])
  assert.deepEqual(offerOf(result(FULL, 7000), ['photographers']).squeezed, ['Photographer'], 'says so when even that had to come down')
})
test('swaps, backups, booked vendors and rebuilding', () => {
  let w = buildWedding(startPlan(result(FULL, 12000), 'b', '2026-12-26')); const cat = 'photographers', now = chosen(w).find((o) => o.cat === cat)!, b = backups(w, cat); assert.ok(b.length === 2 && b.every((x) => x.option.id !== now.id))
  assert.equal(used(w), false, 'our own picks are not the couple using it'); w = swapTo(w, b[0].option.id); assert.equal(chosen(w).filter((o) => o.cat === cat).length, 1); assert.equal(used(w), true)
  const dear = w.options.find((o) => o.name === 'venues 2')!; w = buildWedding({ ...w, options: w.options.map((o) => (o.id === dear.id ? { ...o, status: 'booked' as const } : o)) }); assert.equal(w.options.find((o) => o.id === dear.id)!.status, 'booked'); assert.equal(chosen(w).length, 3); assert.ok(totals(w).estimated <= 1200000)
  assert.equal(offerFor(w, []).lines.length, 3)
})
test('the first email has their date, guests, the posted price and their limit', () => {
  const w = buildWedding(startPlan(result(FULL, 12000), 'b', '2026-12-26')), o = chosen(w).find((x) => x.cat === 'caterers')!, m = message('first', w, o, true)
  assert.match(m.subject, /October 9, 2027/); assert.match(m.body, /100 guests/); assert.match(m.body, /per guest on your website/); assert.ok(m.body.includes(`$${(optionCost(o, 100).total! / 100).toLocaleString('en-US')}`))
  assert.doesNotMatch(message('first', w, { ...o, priceCents: null }, true).body, /limit|\$/)
})
test('a second search adds vendors and leaves the picks alone', () => {
  const w = buildWedding(startPlan(result(FULL, 12000), 'b', '2026-12-26')), n = addResult(w, { ...result({ florists: [300] }, null), rows: [{ category: 'florists', vendors: [v('Cheap Stems', 300)] }] }, 'b-more')
  assert.equal(n.options.length, w.options.length + 1); assert.deepEqual(chosen(n).map((o) => o.id), chosen(w).map((o) => o.id)); assert.ok(backups(n, 'florists').some((x) => x.option.name === 'Cheap Stems'))
})

const data = JSON.parse(readFileSync('tests/plan/vendors.fixture.json', 'utf8')) as Record<string, Vendor[]>
const ask = { town: 'Springfield', state: 'KY', guests: 100, budget: 9000, date: '2027-10-09', categories: ['venues', 'caterers', 'photographers', 'djs'], email: 'c@x.com' }
async function shop() {
  const s = await setup({ PLAN_RESEND_API_KEY: 'k', PLAN_MAIL_FROM: 'HWR <a@b.c>', PLAN_BUDGET_DAILY_USD: '50' }), mails: any[] = [], calls: any[] = [], f = globalThis.fetch
  const find: any = async (o: any) => { calls.push(o); return o.skip ? (o.category === 'djs' ? [v('Cheaper DJ', 450)] : []) : data[o.category] ?? [] }; find.second = true; s.deps.findVendors = find
  globalThis.fetch = (async (_: any, i: any) => { mails.push(JSON.parse(i.body)); return new Response('{}') }) as any
  return { ...s, mails, calls, end: () => { globalThis.fetch = f } }
}
test('free check to paid plan: the total shown before paying is the total that opens, then the second search lands', async () => {
  const s = await shop(); try {
    const b = s.browser(); await b.call('POST', 'budget', ask); await b.call('POST', 'wishes', { keep: ['photographers'] }); await s.settled()
    const offer = (await b.call('GET', 'my-budget')).body.offer; assert.equal(offer.state, 'fits'); assert.deepEqual(offer.keep, ['photographers']); assert.equal(s.calls.filter((c) => c.skip).length, 0, 'the second search waits for a purchase')
    await s.complete(b, 'budget', 2700, 'c@x.com'); const p = (await b.call('GET', 'plan')).body
    assert.equal(totals(p.plan).estimated, offer.total); assert.equal(chosen(p.plan).length, 4); assert.equal(p.more, true); await s.settled()
    const more = s.calls.filter((c) => c.skip); assert.equal(more.length, 4); assert.ok(more.every((c) => c.skip.length > 0), 'it knows who we already have')
    const q = (await b.call('GET', 'plan')).body; assert.equal(q.more, false); assert.ok(q.plan.options.some((o: any) => o.name === 'Cheaper DJ')); assert.equal(totals(q.plan).estimated, offer.total, 'their picks do not move by themselves')
    await b.call('GET', 'plan'); await s.settled(); assert.equal(s.calls.filter((c) => c.skip).length, 4, 'it runs once')
  } finally { s.end() }
})
test('changing the number, the guests and the must-keeps before paying is free, checked and private', async () => {
  const s = await shop(); try {
    const b = s.browser(); await b.call('POST', 'budget', ask); await s.settled(); await s.db.query('update plan_budgets set budget_cents=null') /* a signup from before the number was required */; assert.equal((await b.call('GET', 'my-budget')).body.offer.state, 'nobudget')
    assert.equal((await b.call('POST', 'wishes', { budget: 3000 })).body.offer.state, 'short'); const r = (await b.call('POST', 'wishes', { budget: 9000, guests: 60, keep: ['djs', 'nope'] })).body; assert.equal(r.offer.state, 'fits'); assert.equal(r.offer.guests, 60); assert.equal(r.summary.guests, 60); assert.deepEqual(r.offer.keep, ['djs'])
    for (const bad of [{ budget: -1 }, { budget: 1.5 }, { guests: 0 }, { guests: 'x' }]) assert.equal((await b.call('POST', 'wishes', bad)).status, 400)
    assert.equal((await s.browser().call('POST', 'wishes', { budget: 5000 })).status, 404)
    await s.complete(b, 'budget', 2700, 'c@x.com'); const w = (await b.call('GET', 'plan')).body.plan as Workspace; assert.deepEqual([w.guests, w.budgetCents], [60, 900000]); assert.equal(totals(w).estimated, r.offer.total)
  } finally { s.end() }
})
test('an erased plan stays empty and vendors typed in by hand are never picked for them', async () => {
  const s = await shop(); try {
    const b = s.browser(); await b.call('POST', 'budget', ask); await s.settled(); await s.complete(b, 'budget', 2700, 'c@x.com'); const p = (await b.call('GET', 'plan')).body; await s.settled()
    await b.call('POST', 'plan', { id: p.id, rev: p.rev, plan: p.plan, reset: true }); const e = (await b.call('GET', 'plan')).body; assert.equal(e.plan.options.length, 0); assert.equal(e.more, false)
    await b.call('POST', 'plan', { id: e.id, rev: e.rev, plan: { ...e.plan, options: [{ ...p.plan.options[0], status: 'open' }] } }); assert.equal((await b.call('GET', 'plan')).body.plan.options[0].status, 'open')
  } finally { s.end() }
})
test('the pitch never says more than the numbers do', () => {
  const at = (rows: Record<string, (number | null)[]>, n: number | null) => { const s = say(offerOf(result(rows, n), [])); return [...s.title, s.text, s.help ?? '', ...s.notes, s.cta].join(' ') }
  assert.match(at(FULL, 12000), /Your \$12,000 wedding is possible\. We built it\./); assert.match(at({ ...FULL, florists: [null] }, 12000), /We built most of it.*flowers.*not in the total.*for that, plus tax/)
  assert.doesNotMatch(at(FULL, 7000), /possible/); assert.match(at(FULL, 7000), /could put you over/)
  const tight = at(FULL, 3000); assert.match(tight, /closest we found is \$[\d,]+\. That’s \$[\d,]+ over your number/); assert.match(tight, /can’t promise it gets to \$3,000/); assert.match(tight, /\$27/); assert.doesNotMatch(tight, /possible|built it/)
  const [got, gap] = [...tight.matchAll(/\$([\d,]+)/g)].map((m) => +m[1].replace(',', '')); assert.equal(got - gap, 3000, 'the gap is the real difference')
  for (const x of [at(FULL, null), at({ ...FULL, venues: [null] }, 12000), at({ djs: [900] }, 9000)]) assert.doesNotMatch(x, /\$27|possible|built it/); assert.equal(offerOf(result({ venues: [3000], caterers: [20], djs: [null], cakes: [null] }, 9000), []).state, 'thin')
})
test('who sees a price: everyone we can price, and nobody we cannot', () => {
  const st = (rows: Record<string, (number | null)[]>, n: number | null) => sells(offerOf(result(rows, n), []))
  assert.deepEqual([st(FULL, 12000), st(FULL, 3000), st(FULL, null), st({ ...FULL, venues: [null] }, 12000), sells(null)], [true, true, false, false, false])
})
test('over budget: each vendor email asks for a price that adds up to their number', () => {
  const w = buildWedding(startPlan(result(FULL, 3000), 'x', '2026-12-27')), picks = chosen(w), t = totals(w); assert.ok(t.estimated > 300000)
  const asks = picks.map((o) => +message('first', w, o, true).body.match(/keep this to about \$([\d,]+), with/)![1].replace(',', '')); assert.ok(Math.abs(asks.reduce((a, n) => a + n, 0) - 3000) <= 15 * asks.length, String(asks))
  const fits = buildWedding(startPlan(result(FULL, 12000), 'x', '2026-12-27')); assert.match(message('first', fits, chosen(fits)[0], true).body, /Our limit for this is about/)
})
test('second search: cheaper vendors come first, and a dearer one counts only if it is close', () => {
  const r = (low: number, miles: number | null, x = {}) => ({ read: { fits: true, low, high: null, unit: 'total', miles, ...x } as any }), got = cheaper([r(2500, 80), r(2600, 20), r(900, 70), r(1500, null), r(700, 10, { fits: false }), r(3000, null)], 'photographers', 2000).map((x) => x.read.low)
  assert.deepEqual(got, [900, 1500, 2600]); assert.equal(cheaper([r(2500, 80)], 'photographers', null).length, 1)
})
