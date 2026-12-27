import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setup } from './helpers.js'
import { meantEmail } from '../../src/plan/emailTypo.js'
import { NOTICE_VERSION } from '../../src/plan/notice.js'

test('asks about likely slips and leaves real addresses alone', () => {
  for (const [a, b] of [['a@gmial.com', 'gmail.com'], ['a@gmail.con', 'gmail.com'], ['a@gmai.com', 'gmail.com'], ['a@gmaill.com', 'gmail.com'], ['a@gnail.con', 'gmail.com'], ['a@gmail.co', 'gmail.com'], ['a@gmail.cm', 'gmail.com'], ['a@yaho.com', 'yahoo.com'], ['a@hotmial.com', 'hotmail.com'], ['a@outlok.com', 'outlook.com'], ['a@iclould.com', 'icloud.com'], ['a@gmailcom.', null], ['A.b+c@GMIAL.com', 'gmail.com'], ['a@comcast.ner', 'comcast.net'], ['a@somefarm.con', 'somefarm.com']] as const) assert.equal(meantEmail(a), b && `${a.split('@')[0]}@${b}`, a)
  for (const a of ['a@gmail.com', 'a@ymail.com', 'a@mail.com', 'a@me.com', 'a@live.com', 'a@aol.com', 'a@aim.com', 'a@uky.edu', 'a@school.k12.ky.us', 'a@howardweddingrentals.com', 'a@smith.co', 'a@att.net', 'nope', '']) assert.equal(meantEmail(a), null, a)
})
async function shop() {
  const s = await setup({ PLAN_BUDGET_DAILY_USD: '50', PLAN_RESEND_API_KEY: 'k', PLAN_MAIL_FROM: 'HWR <a@b.c>', PLAN_POSTAL_ADDRESS: 'PO Box 1' }), mails: any[] = [], f = globalThis.fetch
  globalThis.fetch = (async (_: any, i: any) => { mails.push(JSON.parse(i.body)); return new Response(JSON.stringify({ id: `m${mails.length}` })) }) as any
  let open = () => {}; const gate = new Promise<void>((r) => { open = r })
  const search = (wait: boolean) => { s.deps.findVendors = (async () => { if (wait) await gate; return [{ name: 'V', town: 'T', state: 'IL', website: 'https://v.test', phone: null, price: null, covers: null, pricePage: null, low: 20, high: null, unit: 'per_guest' }] }) as any }
  const rows = async (sql: string) => (await s.db.query(sql)).rows
  return { ...s, mails, search, open: () => open(), rows, end: () => { globalThis.fetch = f } }
}
const ask = (b: any, email: string) => b.call('POST', 'budget', { town: 'Salem', state: 'IL', guests: 50, budget: 5000, categories: ['caterers'], email, notice: NOTICE_VERSION })
const consents = `select c.email from plan_consents k join plan_customers c on c.id=k.customer_id where k.withdrawn_at is null order by 1`

test('a sent budget goes again to the corrected address, and the wrong one leaves the list', async () => {
  const s = await shop(); s.search(false); try {
    const b = s.browser(), id = (await ask(b, 'bad@x.com')).body.id; await s.settled(); assert.deepEqual(s.mails.map((m) => m.to[0]), ['bad@x.com'])
    assert.equal((await s.browser().call('POST', 'budget-email', { id, email: 'thief@x.com' })).status, 404)
    assert.equal((await b.call('POST', 'budget-email', { id, email: 'bad@x.com' })).status, 400); assert.equal((await b.call('POST', 'budget-email', { id, email: 'nope' })).status, 400)
    assert.equal((await b.call('POST', 'budget-email', { id, email: 'good@x.com', notice: NOTICE_VERSION })).status, 200)
    assert.deepEqual(s.mails.map((m) => m.to[0]), ['bad@x.com', 'good@x.com']); assert.equal(s.mails[0].subject, s.mails[1].subject); assert.match(s.mails[1].text, /Unsubscribe/)
    assert.deepEqual(await s.rows(consents), [{ email: 'good@x.com' }]); assert.equal((await s.rows(`select 1 from plan_mail where dedupe='budget:${id}' and status='sent'`)).length, 1)
  } finally { s.end() }
})
test('changed while still searching: one email, to the new address', async () => {
  const s = await shop(); s.search(true); try {
    const b = s.browser(), id = (await ask(b, 'bad@x.com')).body.id; assert.equal((await b.call('POST', 'budget-email', { id, email: 'good@x.com', notice: NOTICE_VERSION })).status, 200); assert.equal(s.mails.length, 0)
    s.open(); await s.settled(); assert.deepEqual(s.mails.map((m) => m.to[0]), ['good@x.com'])
  } finally { s.end() }
})
test('someone with a budget of their own stays on the list; unsubscribed people are not re-added', async () => {
  const s = await shop(); s.search(false); try {
    await ask(s.browser(), 'other@x.com'); const b = s.browser(), id = (await ask(b, 'other@x.com')).body.id; await s.settled()
    await ask(s.browser(), 'off@x.com'); await s.settled(); await s.db.query(`update plan_consents set withdrawn_at=now() where customer_id=(select id from plan_customers where email='off@x.com')`)
    await b.call('POST', 'budget-email', { id, email: 'off@x.com', notice: NOTICE_VERSION }); assert.deepEqual(await s.rows(consents), [{ email: 'other@x.com' }])
    for (const n of [1, 2]) assert.equal((await b.call('POST', 'budget-email', { id, email: `n${n}@x.com` })).status, 200); assert.equal((await b.call('POST', 'budget-email', { id, email: 'n3@x.com' })).status, 429)
  } finally { s.end() }
})
test('30 couples on one connection get in; one address still gets 4 a day', async () => {
  const s = await shop(); s.search(false); try {
    const got: number[] = [], one = (i: number) => s.browser().call('POST', 'budget', { town: 'Salem', state: 'IL', guests: 50, budget: 5000, categories: ['caterers'], email: `p${i}@x.com` }, { 'x-real-ip': '1.2.3.4' }); for (let i = 0; i < 31; i++) got.push((await one(i)).status); await s.settled(); assert.deepEqual([got.filter((x) => x === 200).length, got[30]], [30, 429]); assert.equal(s.mails.length, 30)
  } finally { s.end() }
  const t = await shop(); t.search(false); try { const got: number[] = []; for (let i = 0; i < 5; i++) got.push((await ask(t.browser(), 'same@x.com')).status); await t.settled(); assert.deepEqual(got, [200, 200, 200, 200, 429]) } finally { t.end() }
})
