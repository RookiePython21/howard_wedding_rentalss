// The $27 planner through the real API: buying, importing, saving, sharing between devices, reminders.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setup } from './helpers.js'
import { queueReminders } from '../../server/plan/workspaces.js'
import { budgetUpkeep } from '../../server/plan/budgets.js'
import { estimateOf, totals, type Workspace } from '../../src/plan/workspace.js'
import type { Vendor } from '../../src/plan/budget.js'

const data = JSON.parse(readFileSync('tests/plan/vendors.fixture.json', 'utf8')) as Record<string, Vendor[]>
const ask = { town: 'Springfield', state: 'KY', guests: 100, budget: 4000, date: '2027-10-09', categories: ['caterers', 'photographers', 'djs'], email: 'c@x.com' }
async function shop(wait?: Promise<void>) {
  const s = await setup({ PLAN_RESEND_API_KEY: 'k', PLAN_MAIL_FROM: 'HWR <a@b.c>', PLAN_BUDGET_DAILY_USD: '50' }), mails: any[] = [], f = globalThis.fetch
  s.deps.findVendors = async ({ category }) => { await wait; return data[category] ?? [] }
  globalThis.fetch = (async (_: any, i: any) => { mails.push(JSON.parse(i.body)); return new Response('{}') }) as any
  return { ...s, mails, end: () => { globalThis.fetch = f } }
}
const signIn = async (s: Awaited<ReturnType<typeof shop>>, email: string) => { const b = s.browser(); await b.call('POST', 'restore', { email }); await b.call('POST', 'exchange', { token: s.mails.at(-1).text.match(/#token=([\w-]+)/)[1] }); return b }

test('free budget to $27 plan: numbers on the page, in the email and in the plan are the same', async () => {
  const s = await shop(); try {
    const b = s.browser(); assert.equal((await b.call('GET', 'my-budget')).body.status, 'none'); await b.call('POST', 'budget', ask); await s.settled()
    const { summary: mine, offer } = (await b.call('GET', 'my-budget')).body; assert.equal(mine.budget, 4000); const over = mine.total.mean - 4000; assert.ok(over > 0)
    const m = s.mails[0]; assert.ok(m.text.includes(`about $${over.toLocaleString('en-US')} more`)); assert.match(m.html, /\$27, one time/); assert.match(m.html, /budget-planner#b=/); assert.ok(m.html.length < 100_000)
    assert.equal((await b.call('GET', 'plan')).status, 401); await s.complete(b, 'budget', 2700, 'c@x.com')
    const p = (await b.call('GET', 'plan')).body, w = p.plan as Workspace
    assert.deepEqual([w.town, w.guests, w.budgetCents, w.date, p.waiting], ['Springfield', 100, 400000, '2027-10-09', null]); assert.equal(totals(w).estimated, offer.total); assert.equal(w.options.length, 13 - 13 + ask.categories.reduce((n, c) => n + data[c].length, 0))
    assert.match(s.mails.at(-1).text, /\/plan\/my-plan/); assert.equal((await b.call('GET', 'files')).body.files.length, 1, 'the venue kit comes with it')
  } finally { s.end() }
})
test('buying before the search ends: the plan opens at once and vendors arrive later', async () => {
  let go!: () => void; const s = await shop(new Promise<void>((r) => { go = r })); try {
    const b = s.browser(); await b.call('POST', 'budget', ask); await s.complete(b, 'budget', 2700, 'c@x.com')
    const early = (await b.call('GET', 'plan')).body; assert.ok(early.waiting); assert.equal(early.plan.options.length, 0); assert.equal(early.plan.town, 'Springfield')
    const saved = await b.call('POST', 'plan', { id: early.id, rev: early.rev, plan: { ...early.plan, guests: 90 } }); assert.equal(saved.status, 200); go(); await s.settled()
    const late = (await b.call('GET', 'plan')).body; assert.equal(late.waiting, null); assert.ok(late.plan.options.length > 5); assert.equal(late.plan.guests, 90, 'their change is kept'); assert.ok(late.rev > saved.body.rev)
  } finally { s.end() }
})
/** A search that waits until `go` is called, then finds `found`. */
const paused = async (found: Record<string, Vendor[]>) => { let go!: () => void; const gate = new Promise<void>((r) => { go = r }), s = await shop(gate); s.deps.findVendors = async ({ category }) => { await gate; return found[category] ?? [] }; return { ...s, go } }
const orders = async (s: Awaited<ReturnType<typeof shop>>) => (await s.db.query(`select * from plan_orders order by created_at`)).rows

test('the offer is there during the search, and buying early is kept when the plan can be built', async () => {
  const s = await paused(data); try {
    const b = s.browser(); await b.call('POST', 'budget', ask); const now = (await b.call('GET', 'my-budget')).body
    assert.deepEqual(now.wait, { town: 'Springfield', guests: 100, budget: 400000, cats: ask.categories }); assert.equal(now.offer, null)
    const { s: paid } = await s.complete(b, 'budget', 2700, 'c@x.com'); assert.match(paid.params.custom_text.submit.message, /still checking prices near Springfield.*refund you automatically/)
    const receipt = s.mails.find((m) => /building your wedding plan/.test(m.subject)); assert.match(receipt.text, /still checking prices/)
    s.go(); await s.settled(); const [o] = await orders(s); assert.ok(o.early_budget && o.early_done_at); assert.equal(s.stripe.refunded.length, 0); assert.equal((await b.call('GET', 'my-budget')).body.wait, null)
  } finally { s.end() }
})
test('bought early in a town we cannot price: refunded once, told why, and access closes', async () => {
  const s = await paused({ djs: data.djs }); try {
    const b = s.browser(); await b.call('POST', 'budget', ask); await s.complete(b, 'budget', 2700, 'c@x.com'); s.go(); await s.settled()
    assert.equal(s.stripe.refunded.length, 1); assert.deepEqual([s.stripe.refunded[0].payment_intent, s.stripe.refunded[0].amount], ['pi_1', undefined])
    const m = s.mails.filter((x) => x.subject === 'We refunded your $27'); assert.equal(m.length, 1); assert.match(m[0].text, /Too few vendors near Springfield/); assert.equal(m[0].to[0], 'c@x.com')
    await s.browser().call('GET', 'cron', undefined, { authorization: 'Bearer cron-secret' }); assert.equal(s.stripe.refunded.length, 1); assert.equal(s.mails.filter((x) => x.subject === 'We refunded your $27').length, 1)
    s.stripe.charge.get('ch_1').amount_refunded = 2700; await s.hook('charge.refunded', { id: 'ch_1' }); assert.equal((await b.call('GET', 'plan')).status, 401)
    const again = await b.buy('budget', 2700); assert.equal(again.status, 409); assert.equal(again.body.code, 'too_few')
  } finally { s.end() }
})
test('paying just after the search ended with too few prices is refunded too', async () => {
  const s = await paused({ djs: data.djs }); try {
    const b = s.browser(); await b.call('POST', 'budget', ask); const r = await b.buy('budget', 2700); s.go(); await s.settled(); assert.equal(s.stripe.refunded.length, 0)
    await s.hook('checkout.session.completed', s.stripe.pay(r.body.url.split('/').pop(), 'c@x.com')); assert.equal(s.stripe.refunded.length, 1)
  } finally { s.end() }
})
test('a refund that fails is tried again and the owner hears once; an unfinished search is refunded after a day', async () => {
  const s = await paused({}); const cron = () => s.browser().call('GET', 'cron', undefined, { authorization: 'Bearer cron-secret' }); try {
    const b = s.browser(); await b.call('POST', 'budget', ask); await s.complete(b, 'budget', 2700, 'c@x.com'); await cron(); assert.equal(s.stripe.refunded.length, 0, 'still searching')
    await s.db.query(`update plan_orders set paid_at=now()-interval '25 hours'`); s.stripe.refundError = new Error('no permission'); await cron(); await cron()
    assert.equal(s.mails.filter((x) => x.subject === 'A plan refund needs you').length, 1); assert.equal((await orders(s))[0].early_done_at, null)
    s.stripe.refundError = null; await cron(); assert.equal(s.stripe.refunded.length, 1); assert.match(s.mails.find((x) => /We refunded/.test(x.subject)).text, /didn't finish/); s.go(); await s.settled()
  } finally { s.end() }
})
test('an early buyer who upgraded is never refunded by the machine', async () => {
  const s = await paused({ djs: data.djs }); try {
    const b = s.browser(); await b.call('POST', 'budget', ask); await s.complete(b, 'budget', 2700, 'c@x.com'); await s.complete(b, 'planner', 2200, 'c@x.com'); s.go(); await s.settled()
    assert.equal(s.stripe.refunded.length, 0); await s.browser().call('GET', 'cron', undefined, { authorization: 'Bearer cron-secret' }); assert.equal(s.mails.filter((x) => x.subject === 'A plan refund needs you').length, 1); assert.match((await orders(s))[0].review, /refund by hand/)
  } finally { s.end() }
})
test('two devices: the older copy is refused and gets the newer one', async () => {
  const s = await shop(); try {
    const a = s.browser(); await s.complete(a, 'budget', 2700, 'c@x.com'); const p = (await a.call('GET', 'plan')).body, b = await signIn(s, 'c@x.com')
    assert.equal((await b.call('GET', 'plan')).body.id, p.id); assert.equal((await a.call('POST', 'plan', { id: p.id, rev: p.rev, plan: { ...p.plan, guests: 77 } })).body.rev, p.rev + 1)
    const old = await b.call('POST', 'plan', { id: p.id, rev: p.rev, plan: { ...p.plan, guests: 55 } }); assert.equal(old.status, 409); assert.equal(old.body.plan.guests, 77)
  } finally { s.end() }
})
test('nobody else can read or change a plan, even by typing its owner’s email', async () => {
  const s = await shop(); try {
    const a = s.browser(); await s.complete(a, 'budget', 2700, 'c@x.com'); const p = (await a.call('GET', 'plan')).body
    const x = s.browser(); assert.equal((await x.call('GET', 'plan')).status, 401); assert.equal((await x.call('POST', 'plan', { id: p.id, rev: p.rev, plan: p.plan })).status, 401)
    await s.complete(x, 'budget', 2700, 'c@x.com'); assert.notEqual((await x.call('GET', 'plan')).body.id, p.id); assert.equal((await x.call('POST', 'plan', { id: p.id, rev: p.rev, plan: p.plan })).status, 401)
    const k = s.browser(); await s.complete(k, 'venue', 900, 'k@x.com'); assert.equal((await k.call('GET', 'plan')).status, 401, 'the $9 kit does not include it')
  } finally { s.end() }
})
test('upgrades keep the plan; a refund closes it', async () => {
  const s = await shop(); try {
    const b = s.browser(); await s.complete(b, 'venue', 900, 'c@x.com'); await s.complete(b, 'budget', 1800, 'c@x.com'); const p = (await b.call('GET', 'plan')).body; await b.call('POST', 'plan', { id: p.id, rev: p.rev, plan: { ...p.plan, guests: 61 } })
    await s.complete(b, 'planner', 2200, 'c@x.com'); assert.equal((await b.call('GET', 'plan')).body.plan.guests, 61)
    const r = s.browser(); await s.complete(r, 'budget', 2700, 'r@x.com'); await r.call('GET', 'plan'); s.stripe.charge.get('ch_4').amount_refunded = 2700; await s.hook('charge.refunded', { id: 'ch_4' }); assert.equal((await r.call('GET', 'plan')).status, 401)
  } finally { s.end() }
})
test('email link shows the numbers on another device but never opens a purchase', async () => {
  const s = await shop(); try {
    const a = s.browser(); await a.call('POST', 'budget', ask); await s.settled(); const token = s.mails[0].html.match(/#b=([\w.-]+)"/)[1], b = s.browser(), c = await b.call('POST', 'claim', { token })
    assert.equal(c.body.summary.town, 'Springfield'); assert.doesNotMatch(JSON.stringify(c.body), /@/); assert.equal((await b.call('GET', 'plan')).status, 401); assert.equal((await b.call('POST', 'claim', { token: `${token}x` })).status, 400)
    await s.complete(a, 'budget', 2700, 'c@x.com'); assert.equal((await b.call('GET', 'plan')).status, 401)
    await s.complete(b, 'budget', 2700, 'z@x.com'); assert.ok((await b.call('GET', 'plan')).body.plan.options.length > 5, 'the claimed budget moves into the plan')
  } finally { s.end() }
})
test('a second search adds new vendors; another town does not mix in; erase stays erased', async () => {
  const s = await shop(); try {
    const b = s.browser(); await b.call('POST', 'budget', { ...ask, categories: ['djs', 'photographers'] }); await s.settled(); await s.complete(b, 'budget', 2700, 'c@x.com'); const n = (await b.call('GET', 'plan')).body.plan.options.length
    await b.call('POST', 'budget', { ...ask, categories: ['djs', 'caterers'] }); await b.call('POST', 'budget', { ...ask, town: 'Fairview', categories: ['photographers'] }); await s.settled()
    const p = (await b.call('GET', 'plan')).body; assert.equal(p.plan.options.length, n + data.caterers.length); assert.ok(estimateOf(p.plan, 'caterers').cents)
    const e = await b.call('POST', 'plan', { id: p.id, rev: p.rev, plan: p.plan, reset: true }); assert.equal(e.status, 200); const z = (await b.call('GET', 'plan')).body.plan; assert.equal(z.options.length, 0); assert.equal(z.town, '')
  } finally { s.end() }
})
test('bad saves are refused and harmful fields are dropped', async () => {
  const s = await shop(); try {
    const b = s.browser(); await s.complete(b, 'budget', 2700, 'c@x.com'); const p = (await b.call('GET', 'plan')).body
    for (const x of [{}, { id: p.id, rev: 'x', plan: p.plan }, { id: p.id, rev: 1, plan: { version: 1 } }]) assert.equal((await b.call('POST', 'plan', x)).status, 400)
    await b.call('POST', 'plan', { id: p.id, rev: p.rev, plan: { ...p.plan, junk: 'x', options: [{ cat: 'djs', name: 'A', website: 'javascript:1' }] } }); const q = (await b.call('GET', 'plan')).body.plan; assert.ok(!('junk' in q)); assert.equal(q.options[0].website, '')
    for (const [k, v] of [['budget', -1], ['budget', 1.5], ['date', 'soon']] as const) assert.equal((await s.browser().call('POST', 'budget', { ...ask, [k]: v })).status, 400, `${k} ${v}`)
  } finally { s.end() }
})
test('reminders: only when switched on, once per bill, none after a refund', async () => {
  const s = await shop(); try {
    const b = s.browser(); await s.complete(b, 'budget', 2700, 'c@x.com'); const p = (await b.call('GET', 'plan')).body, pay = (id: string, due: string, paidOn = '') => ({ id, label: 'Balance', due, cents: 50000, paidOn })
    const plan = { ...p.plan, options: [{ id: 'v', cat: 'venues', name: 'Barn', priceCents: 200000, status: 'booked', payments: [pay('a', '2027-01-05'), pay('b', '2027-03-01'), pay('c', '2027-01-04', '2027-01-01'), pay('d', '2026-12-01')] }] }
    let rev = (await b.call('POST', 'plan', { id: p.id, rev: p.rev, plan })).body.rev; assert.equal(await queueReminders(s.db, '2027-01-02'), 0)
    rev = (await b.call('POST', 'plan', { id: p.id, rev, plan: { ...plan, reminders: true } })).body.rev; assert.equal(await queueReminders(s.db, '2027-01-02'), 1); assert.equal(await queueReminders(s.db, '2027-01-03'), 0)
    await b.call('GET', 'cron', undefined, { authorization: 'Bearer cron-secret' }); assert.match(s.mails.at(-1).subject, /Payment due January 5, 2027: Barn/); assert.match(s.mails.at(-1).text, /\$500 due/)
    await s.db.query(`update plan_entitlements set status='refunded'`); assert.equal(await queueReminders(s.db, '2027-02-26'), 0)
  } finally { s.end() }
})
test('a buyer who has not opened the plan yet keeps their free budget past 30 days', async () => {
  const s = await shop(); try {
    const b = s.browser(), other = s.browser(); await b.call('POST', 'budget', ask); await other.call('POST', 'budget', { ...ask, email: 'o@x.com' }); await s.settled(); await s.complete(b, 'budget', 2700, 'c@x.com')
    await s.db.query(`update plan_budgets set created_at=now()-interval '40 days'`); s.deps.findVendors!.second = true; await budgetUpkeep(s.deps); assert.equal((await s.db.query(`select 1 from plan_budgets`)).rows.length, 1, 'kept until the second search is in'); s.deps.findVendors!.second = false
    assert.ok((await b.call('GET', 'plan')).body.plan.options.length > 5); await budgetUpkeep(s.deps); assert.equal((await s.db.query(`select 1 from plan_budgets`)).rows.length, 0)
  } finally { s.end() }
})
