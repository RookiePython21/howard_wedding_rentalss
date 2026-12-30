// 2026-12-28: a buyer clicked our email, paid $27 and her plan opened blank. Her search was in one session, her payment in another.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setup } from './helpers.js'
import { inTurn } from '../../src/plan/client.js'
import type { Vendor } from '../../src/plan/budget.js'

const data = JSON.parse(readFileSync('tests/plan/vendors.fixture.json', 'utf8')) as Record<string, Vendor[]>
const ask = { town: 'Springfield', state: 'KY', guests: 100, budget: 9000, date: '2027-10-09', categories: ['venues', 'caterers', 'photographers', 'djs'], email: 'c@x.com' }
async function shop(gate?: Promise<void>) {
  const s = await setup({ PLAN_RESEND_API_KEY: 'k', PLAN_MAIL_FROM: 'HWR <a@b.c>', PLAN_BUDGET_DAILY_USD: '50', PLAN_ALERT_EMAIL: 'owner@x.com' }), mails: any[] = [], f = globalThis.fetch
  s.deps.findVendors = async ({ category }) => { await gate; return data[category] ?? [] }
  globalThis.fetch = (async (_: any, i: any) => { mails.push(JSON.parse(i.body)); return new Response('{}') }) as any
  const cron = () => s.browser().call('GET', 'cron', undefined, { authorization: 'Bearer cron-secret' })
  const saved = async () => (await s.db.query('select data from plan_workspaces')).rows.map((r) => r.data)
  return { ...s, mails, cron, saved, end: () => { globalThis.fetch = f } }
}
const link = (s: any) => /budget-planner#b=([\w.-]+)/.exec(s.mails[0].text)![1]

test('her exact path: the email link splits into two sessions, and the plan still opens full', async () => {
  const s = await shop(); try {
    await s.browser().call('POST', 'budget', ask); await s.settled(); const token = link(s)
    // Another browser. The claim and the page view each get a session, and the page view's cookie wins.
    const claimed = s.browser(), kept = s.browser(); assert.equal((await claimed.call('POST', 'claim', { token })).body.offer.state, 'fits'); await kept.call('POST', 'event', { name: 'landing_view' }); assert.notEqual(claimed.cookie, kept.cookie)
    const { w } = await s.complete(kept, 'budget', 2700, 'c@x.com', { search: token }); assert.equal(w.body.result, 'paid'); await s.settled()
    const [plan] = await s.saved(); assert.ok(plan, 'built at payment, before she opens it'); assert.equal(plan.town, 'Springfield'); assert.equal(Object.keys(plan.built).length, 4)
    const p = (await kept.call('GET', 'plan')).body; assert.equal(p.plan.budgetCents, 900000); assert.equal(p.plan.options.filter((o: any) => o.status === 'chosen').length, 4)
  } finally { s.end() }
})
test('no search attached means no charge', async () => {
  const s = await shop(); try {
    const b = s.browser(); for (const search of [undefined, 'junk', 5]) { const r = await b.buy('budget', 2700, undefined, { search }); assert.deepEqual([r.status, r.body.code], [409, 'search_first']) }
    assert.equal(s.stripe.creates, 0)
  } finally { s.end() }
})
test('proof of one search never replaces the search already in this browser', async () => {
  const s = await shop(); try {
    await s.browser().call('POST', 'budget', { ...ask, town: 'Danville', email: 'other@x.com' }); await s.settled(); const token = link(s)
    const b = s.browser(); await b.call('POST', 'budget', ask); await s.settled(); await s.complete(b, 'budget', 2700, 'c@x.com', { search: token })
    assert.equal((await b.call('GET', 'plan')).body.plan.town, 'Springfield')
  } finally { s.end() }
})
test('bought during the search and never opened: the plan fills in by itself, and the email does not sell it again', async () => {
  let go!: () => void; const s = await shop(new Promise<void>((r) => { go = r })); try {
    const b = s.browser(); await b.call('POST', 'budget', ask); await s.complete(b, 'budget', 2700, 'c@x.com'); go(); await s.settled()
    assert.equal(Object.keys((await s.saved())[0].built).length, 4)
    const m = s.mails.find((x) => /wedding budget: /.test(x.subject)); assert.ok(m); for (const x of [m.text, m.html]) { assert.doesNotMatch(x, /\$27|budget-planner/); assert.match(x, /\/plan\/my-plan/) }
    assert.equal((await s.cron()).body.plans.blank, 0); assert.ok(!s.mails.some((x) => /URGENT/.test(x.subject)))
  } finally { s.end() }
})
test('a blank plan shows the search she starts next, even with no town yet', async () => {
  let go!: () => void; const s = await shop(new Promise<void>((r) => { go = r })); try {
    const b = s.browser(); await b.call('POST', 'event', { name: 'landing_view' }); await sold(s, b); assert.equal((await b.call('GET', 'plan')).body.waiting, null)
    await b.call('POST', 'budget', ask); assert.ok((await b.call('GET', 'plan')).body.waiting, 'the page keeps checking'); go(); await s.settled()
    const p = (await b.call('GET', 'plan')).body; assert.equal(p.waiting, null); assert.equal(Object.keys(p.plan.built).length, 4)
  } finally { s.end() }
})
test('if a paid plan is ever blank anyway, the owner hears once, within the hour', async () => {
  const s = await shop(); try {
    const b = s.browser(); await b.call('POST', 'event', { name: 'landing_view' }); await sold(s, b); await s.cron(); assert.ok(!s.mails.some((x) => /URGENT/.test(x.subject)), 'not in the first minutes')
    await s.db.query(`update plan_orders set paid_at=now()-interval '31 minutes'`); assert.equal((await s.cron()).body.plans.blank, 1); await s.cron()
    const m = s.mails.filter((x) => /URGENT/.test(x.subject)); assert.equal(m.length, 1); assert.equal(m[0].to[0], 'owner@x.com'); assert.match(m[0].text, /ord_blank/)
    await b.call('POST', 'budget', ask); await s.settled(); assert.deepEqual((await s.cron()).body.plans, { built: 0, blank: 0 })
    const p = (await b.call('GET', 'plan')).body; await b.call('POST', 'plan', { id: p.id, rev: p.rev, plan: p.plan, reset: true }); assert.equal((await s.cron()).body.plans.blank, 0, 'erasing it themselves is not an alarm')
  } finally { s.end() }
})
/** A paid order with no search, the way hers was saved. */
async function sold(s: Awaited<ReturnType<typeof shop>>, _b: unknown) {
  const h = (await s.db.query('select id_hash from plan_sessions')).rows[0].id_hash
  await s.db.query(`insert into plan_customers(id,email) values('cus_b','b@x.com')`); await s.db.query(`insert into plan_orders(id,customer_id,session_hash,idempotency_key,target,currency,subtotal_cents,paid_cents,status,return_path,paid_at) values('ord_blank','cus_b',$1,'k','budget','usd',2700,2700,'paid','/plan',now())`, [h]); await s.db.query(`insert into plan_entitlements(order_id,customer_id,tier,status) values('ord_blank','cus_b','budget','active')`)
}
test('requests that can start a session go one at a time, and a stuck or failed one does not block the rest', async () => {
  const log: string[] = [], step = (n: string, ms: number) => () => new Promise<string>((r) => { log.push(`+${n}`); setTimeout(() => { log.push(`-${n}`); r(n) }, ms) })
  await Promise.all([inTurn(step('a', 20)), inTurn(step('b', 1)), inTurn(step('c', 1))]); assert.deepEqual(log, ['+a', '-a', '+b', '-b', '+c', '-c'])
  const bad = inTurn(() => Promise.reject(new Error('x'))), next = inTurn(async () => 'ok'); await assert.rejects(bad); assert.equal(await next, 'ok')
  void inTurn(() => new Promise(() => undefined)); assert.equal(await inTurn(async () => 'free', 30), 'free')
})
