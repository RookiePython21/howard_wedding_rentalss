import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setup } from './helpers.js'
import { budgetRow, budgetTotal, cleanTown, type Vendor } from '../../src/plan/budget.js'
import { publicUrl } from '../../server/plan/crawl.js'
import { settle, type FindVendors } from '../../server/plan/vendors.js'

const data = JSON.parse(readFileSync('tests/plan/vendors.fixture.json', 'utf8')) as Record<string, Vendor[]> // names made up, prices as really posted
const flat = (...n: (number | null)[]) => n.map((low) => ({ low, high: null, unit: 'flat' }) as Vendor)
const ask = { town: 'Springfield', state: 'KY', guests: 100, budget: 20000, categories: ['caterers', 'photographers', 'djs'], email: 'c@x.com' }

test('range is the mean less $1,000 to plus $1,000', () => {
  assert.deepEqual(budgetRow(flat(1000, 5000, 6000), 50), { mean: 4000, low: 3000, high: 5000, priced: 3 })
  assert.deepEqual(budgetRow(flat(1000, null, 5000), 50), { mean: 3000, low: 2000, high: 4000, priced: 2 }) // no price: not counted as $0
  assert.deepEqual(budgetRow(flat(300, 400), 50), { mean: 350, low: 300, high: 1350, priced: 2 }) // never below the cheapest real price
  assert.equal(budgetRow(flat(null, null), 50), null); assert.equal(budgetRow([], 50), null)
  assert.deepEqual(budgetTotal([{ mean: 1, low: 1, high: 2, priced: 1 }, null, { mean: 4, low: 3, high: 5, priced: 1 }]), { mean: 5, low: 4, high: 7, counted: 2 })
})
test('per-guest prices follow the guest count; the example on the page is right', () => {
  const at = (g: number) => ['caterers', 'photographers', 'djs'].map((c) => { const r = budgetRow(data[c], g)!; return [r.low, r.high, r.priced] })
  const page = readFileSync('src/plan/pages/Cost.tsx', 'utf8').match(/EXAMPLE: .*?= (\[\[.*\]\])/)![1].replace(/'/g, '"')
  assert.deepEqual(at(100), (JSON.parse(page) as (string | number)[][]).map((r) => r.slice(1)))
  assert.deepEqual(at(200)[0], [2490, 4150, 3]) // the cheapest caterer comes to $2,490
})
test('code removes anything the site does not say', () => {
  const v = { name: 'A', town: 'T', state: 'KY', website: 'https://a.com' }, k = { name: 'A', right_business: true, price: 'From $1,500', price_covers: 'Five hours', price_page: 'https://a.com/p', budget_low: 1500, budget_high: null, budget_unit: 'flat' as const, phone: '(270) 555-0101' }
  const text = 'Weddings start at $1,500. Call 270.555.0101'
  assert.deepEqual([settle(v, k, text)!.low, settle(v, k, text)!.phone], [1500, '2705550101'])
  assert.equal(settle(v, { ...k, budget_low: 1400 }, text)!.low, null); assert.equal(settle(v, { ...k, price: 'From $1,400' }, text)!.price, null)
  assert.equal(settle(v, { ...k, phone: '270-555-9999' }, text)!.phone, null); assert.equal(settle(v, { ...k, right_business: false }, text), null); assert.equal(settle(v, undefined, text), null)
  assert.equal(settle(v, { ...k, price_page: 'https://evil.com/p' }, text)!.pricePage, 'https://a.com'); assert.equal(settle({ ...v, website: 'https://www.yelp.com/a' }, k, text), null)
})
test('only public web addresses are opened; towns are plain names', () => {
  for (const u of ['http://localhost/', 'http://127.0.0.1/', 'http://169.254.169.254/latest', 'http://[::1]/', 'http://2130706433/', 'file:///etc/passwd', 'https://a.internal/', 'https://a.com:8080/', 'https://u:p@a.com/']) assert.equal(publicUrl(u), false, u)
  assert.equal(publicUrl('https://www.a-b.co.uk/x'), true)
  assert.equal(cleanTown("  Coeur d’Alene "), "Coeur d'Alene"); assert.equal(cleanTown('St. Louis'), 'St. Louis'); for (const t of ['', 'x', '<b>', 'a\nb: c', 'Town; drop', 7]) assert.equal(cleanTown(t), null)
})

async function shop(find: FindVendors, env: Record<string, string> = {}) {
  const s = await setup({ PLAN_RESEND_API_KEY: 'k', PLAN_MAIL_FROM: 'HWR <a@b.c>', PLAN_BUDGET_DAILY_USD: '50', ...env }), mails: any[] = [], f = globalThis.fetch; let calls = 0
  s.deps.findVendors = async (o) => { calls++; return find(o) }
  globalThis.fetch = (async (_: any, i: any) => { mails.push(JSON.parse(i.body)); return new Response('{}') }) as any
  return { ...s, mails, get calls() { return calls }, end: () => { globalThis.fetch = f } }
}
test('request to email: one message, budget first, then vendors; the next couple in town costs nothing', async () => {
  const s = await shop(async ({ category, onSpend }) => { onSpend(0.4); return data[category] ?? [] })
  try {
    const b = s.browser(), r = await b.call('POST', 'budget', { ...ask, marketing: true }); assert.equal(r.status, 200); assert.equal(r.body.total, 3); await s.settled()
    assert.deepEqual((await b.call('GET', `budget-status?id=${r.body.id}`)).body, { status: 'sent', done: 3, total: 3 }); assert.equal((await s.browser().call('GET', `budget-status?id=${r.body.id}`)).status, 404)
    assert.equal(s.mails.length, 1); const m = s.mails[0]; assert.deepEqual(m.to, ['c@x.com']); assert.equal(m.subject, 'Your Springfield wedding budget: $3,050 to $7,450')
    for (const t of [m.text, m.html]) { assert.match(t, /\$1,250 to \$2,580/); assert.match(t, /\(270\) 555-0101/); assert.match(t, /approximate/i); assert.match(t, /Average \$1,110, from 4 posted prices/); assert.doesNotMatch(t, /undefined|NaN|null/) }
    assert.match(m.html, /Sample &amp; Sons &lt;DJs&gt;/); assert.ok(m.html.length < 100_000, 'Gmail cuts off longer emails')
    assert.equal((await s.db.query(`select 1 from plan_consents`)).rows.length, 1); assert.equal((await s.db.query(`select payload from plan_mail`)).rows[0].payload, null)
    assert.equal(Number((await s.db.query(`select sum(usd) s from plan_ai_spend`)).rows[0].s).toFixed(2), '1.20')
    await s.browser().call('POST', 'budget', { ...ask, town: 'springfield', guests: 200, email: 'd@x.com' }); await s.settled(); assert.equal(s.calls, 3); assert.equal(s.mails.length, 2)
  } finally { s.end() }
})
test('two couples at once share one search and each get one email', async () => {
  const s = await shop(async ({ category }) => { await new Promise((r) => setTimeout(r, 30)); return data[category] ?? [] })
  try { await Promise.all(['a@x.com', 'b@x.com'].map((email) => s.browser().call('POST', 'budget', { ...ask, email }))); await s.settled(); assert.equal(s.calls, 3); assert.deepEqual(s.mails.map((m) => m.to[0]).sort(), ['a@x.com', 'b@x.com']) } finally { s.end() }
})
test('one search fails twice: the rest still goes out and says so', async () => {
  const s = await shop(async ({ category }) => { if (category === 'djs') throw new Error('down'); return data[category] ?? [] })
  try { await s.browser().call('POST', 'budget', ask); await s.settled(); assert.equal(s.calls, 4); assert.equal(s.mails.length, 1); assert.match(s.mails[0].text, /DJ: We could not finish this search/); assert.match(s.mails[0].text, /covers 2 of the 3/) } finally { s.end() }
})
test('no posted prices: no made-up number', async () => {
  const s = await shop(async () => [data.caterers[3]])
  try { await s.browser().call('POST', 'budget', { ...ask, categories: ['caterers'] }); await s.settled(); assert.equal(s.mails[0].subject, 'Your Springfield wedding vendor list'); assert.doesNotMatch(s.mails[0].text, /\$\d/) } finally { s.end() }
})
test('daily dollar limit holds under a rush, and waiting budgets go out later', async () => {
  const s = await shop(async ({ category, onSpend }) => { onSpend(0.9); return data[category] ?? [] }, { PLAN_BUDGET_DAILY_USD: '2' })
  try {
    await s.browser().call('POST', 'budget', ask); await s.settled(); assert.equal(s.calls, 2); assert.equal(s.mails.length, 0)
    await s.db.query(`update plan_ai_spend set created_at=now()-interval '25 hours'`); await s.browser().call('GET', 'cron', undefined, { authorization: 'Bearer cron-secret' }); await s.settled(); assert.equal(s.calls, 3); assert.equal(s.mails.length, 1)
  } finally { s.end() }
})
test('everything down: nothing is sent, and the next day tries again', async () => {
  let up = false; const s = await shop(async ({ category }) => { if (!up) throw new Error('down'); return data[category] ?? [] })
  try {
    await s.browser().call('POST', 'budget', ask); await s.settled(); assert.equal(s.mails.length, 0); assert.equal(s.calls, 6); up = true
    await s.db.query(`update plan_town_lists set updated_at=now()-interval '21 hours'`); await s.browser().call('GET', 'cron', undefined, { authorization: 'Bearer cron-secret' }); await s.settled(); assert.equal(s.mails.length, 1)
  } finally { s.end() }
})
test('searches cut off by the time limit restart by themselves and the whole budget goes out', async () => {
  let slow = true; const s = await shop(async ({ category, signal }) => { if (slow && category === 'djs') { await new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('search stopped')))) } return data[category] ?? [] })
  s.deps.runMs = 60; let resumed = 0
  s.deps.resume = async (id) => { resumed++; slow = resumed < 3; assert.equal((await s.browser().call('POST', 'resume', { id })).status, 401); assert.equal((await s.browser().call('POST', 'resume', { id }, { authorization: 'Bearer cron-secret' })).status, 200) }
  const wait = setInterval(() => undefined, 20) // the time limit alone does not keep the test running
  try { await s.browser().call('POST', 'budget', ask); await s.settled(); assert.equal(resumed, 3); assert.equal(s.mails.length, 1); assert.doesNotMatch(s.mails[0].text, /could not finish/) } finally { clearInterval(wait); s.end() }
})
test('after 30 minutes the couple gets what is ready; the owner hears about a budget over an hour late, once', async () => {
  const s = await shop(async ({ category, signal }) => { if (category === 'djs') { await new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('search stopped')))) } return data[category] ?? [] }, { PLAN_ALERT_EMAIL: 'owner@x.com' })
  s.deps.runMs = 60; const cron = async () => { await s.browser().call('GET', 'cron', undefined, { authorization: 'Bearer cron-secret' }); await s.settled() }
  const wait = setInterval(() => undefined, 20)
  try {
    await s.browser().call('POST', 'budget', ask); await s.settled(); assert.equal(s.mails.length, 0)
    await s.db.query(`update plan_budgets set created_at=now()-interval '31 minutes'`)
    await s.db.query(`update plan_town_lists set status='working', lease_until=now()+interval '5 minutes' where category='djs'`); await cron(); assert.equal(s.mails.length, 0, 'a late budget waits for a search that is running')
    await s.db.query(`update plan_town_lists set status='queued', lease_until=null where category='djs'`); await cron(); assert.equal(s.mails.length, 1); assert.match(s.mails[0].text, /DJ: We could not finish this search/)
    s.deps.findVendors = async () => { throw new Error('down') }
    await s.browser().call('POST', 'budget', { ...ask, town: 'Elsewhere', email: 'e@x.com' }); await s.settled(); await s.db.query(`update plan_budgets set created_at=now()-interval '2 hours' where status='working'`)
    await cron(); await cron(); const late = s.mails.slice(1); assert.deepEqual(late.map((m) => m.to[0]), ['owner@x.com']); assert.doesNotMatch(late[0].text, /e@x\.com/)
  } finally { clearInterval(wait); s.end() }
})
test('the state typed into the town box is dropped', async () => {
  const s = await shop(async ({ category }) => data[category] ?? [])
  try { for (const [i, t] of ['Springfield, KY', 'Springfield KY', 'Springfield ky'].entries()) await s.browser().call('POST', 'budget', { ...ask, town: t, state: 'KY', email: `t${i}@x.com` }); await s.settled(); assert.equal(s.mails.length, 3); assert.equal(s.calls, 3); assert.deepEqual([...new Set((await s.db.query(`select town from plan_budgets`)).rows.map((r) => r.town))], ['Springfield']) } finally { s.end() }
})
test('bad requests and closed shop', async () => {
  const s = await shop(async () => [])
  try {
    for (const [k, v] of [['town', '<script>'], ['state', 'ZZ'], ['guests', 0], ['guests', '100'], ['budget', null], ['budget', undefined], ['budget', '5000'], ['categories', ['toString']], ['email', 'nope']] as const) assert.equal((await s.browser().call('POST', 'budget', { ...ask, [k]: v })).status, 400, `${k} ${v}`)
    s.deps.findVendors = null; assert.equal((await s.browser().call('POST', 'budget', ask)).status, 503); assert.equal((await s.browser().call('GET', 'me')).body.budgetsOpen, false)
  } finally { s.end() }
})
