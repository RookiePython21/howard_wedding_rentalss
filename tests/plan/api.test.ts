import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from './helpers.js'
import { sign } from '../../server/plan/security.js'
import { sampleDraft } from '../../src/plan/sample.js'
import { reconcile } from '../../server/plan/orders.js'
import { queueFollowups } from '../../server/plan/followups.js'
import { render } from '../../server/plan/mail.js'

test('$9, $40, $20: three payments, one buyer, $69, three fixed fees', async () => {
  const s = await setup(); const b = s.browser()
  await s.complete(b, 'venue', 900, 'a@x.com'); await s.complete(b, 'planner', 4000, 'a@x.com'); await s.complete(b, 'complete', 2000, 'a@x.com')
  const f = await b.call('GET', 'files'); assert.equal(f.body.tier, 'complete'); assert.equal(f.body.files.length, 3)
  const t = (await s.db.query(`select sum(subtotal_cents)::int s, count(*)::int n, count(distinct customer_id)::int c, sum(fee_cents)::int f from plan_orders where status='paid'`)).rows[0]
  assert.deepEqual([t.s, t.n, t.c], [6900, 3, 1]); assert.equal(t.f, 26 + 116 + 58 + 90)
  assert.equal(s.stripe.sessions.get('cs_test_2').params.customer_email, 'a@x.com')
  const again = await b.buy('planner', 0); assert.equal(again.body.code, 'already_owned')
})
test('other paths: direct planner, direct complete, kit straight to complete', async () => {
  const s = await setup()
  for (const [a, ca, z, cz] of [['planner', 4900, 'complete', 2000], ['venue', 900, 'complete', 6000]] as const) { const b = s.browser(); await s.complete(b, a, ca, `${a}@x.com`); await s.complete(b, z, cz, `${a}@x.com`); assert.equal((await b.call('GET', 'files')).body.tier, 'complete') }
  const d = s.browser(); await s.complete(d, 'complete', 6900, 'd@x.com'); assert.equal((await d.call('GET', 'me')).body.tier, 'complete')
})
test('spoofed price and unknown products are refused', async () => {
  const s = await setup(); const b = s.browser()
  const r = await b.buy('complete', 100); assert.equal(r.status, 409); assert.equal(r.body.quote.dueCents, 6900)
  assert.equal((await b.buy('toString', 0)).status, 400); assert.equal((await b.buy('venue', 900, 'short')).status, 400); assert.equal(s.stripe.creates, 0)
})
test('double click, same key and second tab open one checkout', async () => {
  const s = await setup(); const b = s.browser(); await b.call('POST', 'event', { name: 'landing_view', route: '/plan/venues' })
  const k = 'same-key-1234567890'; const rs = await Promise.all([b.buy('venue', 900, k), b.buy('venue', 900, k), b.buy('venue', 900)])
  assert.equal(new Set(rs.map((r) => r.body.url)).size, 1); assert.equal(s.stripe.creates, 1)
})
test('switching products closes the earlier checkout; a just-paid one is not charged again', async () => {
  const s = await setup(); const b = s.browser()
  await b.buy('venue', 900); await b.buy('planner', 4900); assert.equal(s.stripe.sessions.get('cs_test_1').status, 'expired')
  s.stripe.pay('cs_test_2', 'q@x.com') // paid, webhook still on its way
  const r = await b.buy('complete', 6900); assert.equal(r.body.code, 'price_changed'); assert.equal(r.body.quote.dueCents, 2000)
})
test('redirect alone grants nothing; another browser sees nothing', async () => {
  const s = await setup(); const b = s.browser(); const r = await b.buy('venue', 900); const id = s.stripe.sessions.get(r.body.url.split('/').pop()).client_reference_id
  assert.equal((await b.call('GET', `order?order=${id}`)).body.status, 'open'); assert.equal((await b.call('GET', 'files')).status, 401)
  assert.equal((await s.browser().call('GET', `order?order=${id}`)).status, 404)
})
test('late webhook: the order page confirms with Stripe directly', async () => {
  const s = await setup(); const b = s.browser(); const r = await b.buy('venue', 900); const ses = s.stripe.pay(r.body.url.split('/').pop(), 'l@x.com')
  assert.equal((await b.call('GET', `order?order=${ses.client_reference_id}`)).body.status, 'paid'); assert.equal((await s.hook('checkout.session.completed', ses)).body.result, 'already_final')
})
test('duplicate and concurrent webhooks fulfill once', async () => {
  const s = await setup(); const b = s.browser(); const r = await b.buy('venue', 900); const ses = s.stripe.pay(r.body.url.split('/').pop(), 'w@x.com')
  const rs = await Promise.all([s.hook('checkout.session.completed', ses, 'evt_1'), s.hook('checkout.session.completed', ses, 'evt_1'), s.hook('checkout.session.async_payment_succeeded', ses, 'evt_2')])
  assert.equal(rs.filter((x) => x.body.result === 'paid').length, 1)
  for (const [t, n] of [['plan_entitlements', 1], ['plan_mail', 1]] as const) assert.equal((await s.db.query(`select count(*)::int n from ${t}`)).rows[0].n, n)
  assert.equal((await s.db.query(`select count(*)::int n from plan_events where name='payment_confirmed'`)).rows[0].n, 1)
})
test('bad signature and unrelated checkouts are ignored', async () => {
  const s = await setup(); assert.equal((await s.browser().call('POST', 'webhook', '{}', { 'stripe-signature': 't=1,v1=x' })).status, 400)
  s.stripe.sessions.set('cs_print', { id: 'cs_print', metadata: { source: 'howard-wedding-rentals-website' }, client_reference_id: 'x' }); assert.equal((await s.hook('checkout.session.completed', { id: 'cs_print' })).body.result, 'ignored')
})
test('webhook before our save completes: attaches the session and fulfills', async () => {
  const s = await setup(); const b = s.browser(); const r = await b.buy('venue', 900); const ses = s.stripe.pay(r.body.url.split('/').pop(), 'e@x.com')
  await s.db.query(`update plan_orders set checkout_id=null, checkout_url=null, status='creating'`)
  assert.equal((await s.hook('checkout.session.completed', ses)).body.result, 'paid')
  s.stripe.sessions.set('cs_ghost', { ...ses, id: 'cs_ghost', metadata: { app: 'hwr_plan', plan_order_id: 'ord_missing' } }); assert.equal((await s.hook('checkout.session.completed', { id: 'cs_ghost' })).status, 500)
})
test('Stripe timeout: retry with the same key makes one session', async () => {
  const s = await setup(); const b = s.browser(); await b.call('POST', 'event', { name: 'landing_view' }); s.stripe.failNext = true; const k = 'retry-key-1234567890'
  assert.equal((await b.buy('venue', 900, k)).status, 502); assert.equal((await b.buy('venue', 900, k)).status, 200); assert.equal(s.stripe.creates, 1)
})
test('delayed payment: pending, blocks a second charge, then clears or fails', async () => {
  const s = await setup()
  for (const [end, want] of [['async_payment_succeeded', 'paid'], ['async_payment_failed', 'failed']] as const) {
    const b = s.browser(); const r = await b.buy('venue', 900); const ses = s.stripe.pay(r.body.url.split('/').pop(), `${end}@x.com`, 'unpaid')
    await s.hook('checkout.session.completed', ses); assert.equal((await b.call('GET', `order?order=${ses.client_reference_id}`)).body.status, 'processing'); assert.equal((await b.buy('planner', 4900)).body.code, 'payment_pending')
    if (want === 'paid') s.stripe.sessions.get(ses.id).payment_status = 'paid'
    await s.hook(`checkout.session.${end}`, ses); assert.equal((await b.call('GET', `order?order=${ses.client_reference_id}`)).body.status, want)
  }
})
test('wrong amount or currency goes to review, not to files', async () => {
  const s = await setup(); for (const patch of [{ amount_total: 1 }, { currency: 'eur' }, { livemode: true }]) { const b = s.browser(); const r = await b.buy('venue', 900); const ses = s.stripe.pay(r.body.url.split('/').pop(), 'm@x.com'); Object.assign(ses, patch); assert.equal((await s.hook('checkout.session.completed', ses)).body.result, 'review'); assert.equal((await b.call('GET', 'files')).status, 401) }
})
test('sales tax is excluded from the credit and the reported value', async () => {
  const s = await setup({ PLAN_TAX_ENABLED: 'yes' }); const b = s.browser(); const r = await b.buy('venue', 900); const ses = s.stripe.pay(r.body.url.split('/').pop(), 't@x.com'); Object.assign(ses, { amount_total: 954, total_details: { amount_tax: 54 } })
  assert.equal((await s.hook('checkout.session.completed', ses)).body.result, 'paid'); assert.equal((await b.call('GET', 'me')).body.quotes.planner.dueCents, 4000)
})
test('refunding an upgrade restores the earlier tier; a refunded base is flagged', async () => {
  const s = await setup(); const b = s.browser(); await s.complete(b, 'venue', 900, 'r@x.com'); await s.complete(b, 'planner', 4000, 'r@x.com')
  const link = (await b.call('GET', 'files')).body.files.find((f: any) => f.tier === 'planner').url.replace('/api/plan/', '')
  assert.equal((await b.call('GET', link)).status, 200)
  s.stripe.charge.get('ch_1').amount_refunded = 900; assert.equal((await s.hook('charge.refunded', { id: 'ch_1' })).body.result, 'review'); assert.equal((await b.call('GET', 'me')).body.tier, 'planner')
  s.stripe.charge.get('ch_2').amount_refunded = 1000; assert.equal((await s.hook('charge.refunded', { id: 'ch_2' })).body.result, 'review'); assert.equal((await b.call('GET', 'me')).body.tier, 'planner')
  s.stripe.charge.get('ch_2').amount_refunded = 4000; await s.hook('charge.refunded', { id: 'ch_2' }); assert.equal((await b.call('GET', 'me')).body.tier, null); assert.equal((await b.call('GET', link)).status, 403)
  const c = s.browser(); await s.complete(c, 'venue', 900, 'k@x.com'); await s.complete(c, 'planner', 4000, 'k@x.com'); s.stripe.charge.get('ch_4').amount_refunded = 4000; await s.hook('charge.refunded', { id: 'ch_4' }); assert.equal((await c.call('GET', 'me')).body.tier, 'venue')
})
test('buying with someone else’s email does not open their files', async () => {
  const s = await setup(); await s.complete(s.browser(), 'complete', 6900, 'victim@x.com'); const thief = s.browser(); await s.complete(thief, 'venue', 900, 'victim@x.com')
  assert.equal((await thief.call('GET', 'me')).body.tier, 'venue'); assert.equal((await thief.call('GET', 'files')).body.files.length, 1)
  assert.match((await s.db.query(`select review from plan_orders where target='venue'`)).rows[0].review, /Duplicate/)
})
test('restore: same answer for strangers, single-use link, credit follows, no token at rest', async () => {
  const s = await setup(); await s.complete(s.browser(), 'venue', 900, 'me@x.com'); const b = s.browser()
  const yes = await b.call('POST', 'restore', { email: 'ME@x.com', next: '/plan/planner' }); const no = await b.call('POST', 'restore', { email: 'no@x.com' }); assert.deepEqual(yes.body, no.body)
  const m = (await s.db.query(`select payload from plan_mail where template='restore'`)).rows; assert.equal(m.length, 1); const token = m[0].payload.token
  assert.equal((await s.db.query(`select 1 from plan_restore_tokens where token_hash=$1`, [token])).rows.length, 0)
  const ok = await b.call('POST', 'exchange', { token }); assert.equal(ok.body.next, '/plan/planner'); assert.equal((await b.call('GET', 'me')).body.quotes.planner.dueCents, 4000)
  assert.equal((await s.browser().call('POST', 'exchange', { token })).status, 400)
  await b.call('POST', 'restore', { email: 'me@x.com', next: 'https://evil.test' }); const t2 = (await s.db.query(`select payload from plan_mail where template='restore' order by id desc limit 1`)).rows[0].payload.token
  await s.db.query(`update plan_restore_tokens set expires_at=now()-interval '1 minute' where used_at is null`); assert.equal((await b.call('POST', 'exchange', { token: t2 })).status, 400)
})
test('downloads: tampered, expired and higher-tier links fail', async () => {
  const s = await setup(); const b = s.browser(); const { order } = await s.complete(b, 'venue', 900, 'f@x.com'); const k = 'x'.repeat(40); const good = (await b.call('GET', 'files')).body.files[0].url.split('t=')[1]
  assert.equal((await b.call('GET', `download?t=${good}`)).headers.get('cache-control'), 'private, no-store'); assert.equal((await b.call('GET', `download?t=${good}x`)).status, 403)
  assert.equal((await b.call('GET', `download?t=${sign({ f: 'f-venue', o: order, s: 'x', exp: Date.now() - 1 }, k)}`)).status, 403); assert.equal((await b.call('GET', `download?t=${sign({ f: 'f-complete', o: order, s: 'x', exp: Date.now() + 9999 }, k)}`)).status, 403)
})
test('checkout stays closed when off, and on a live key without sign-off', async () => {
  const a = await setup({ PLAN_CHECKOUT_ENABLED: 'no' }); assert.equal((await a.browser().buy('venue', 900)).status, 503)
  const l = await setup({ PLAN_STRIPE_SECRET_KEY: 'sk_live_x' }); assert.equal((await l.browser().buy('venue', 900)).status, 503); assert.equal((await l.browser().call('GET', 'me')).body.testMode, false)
})
test('email report: honest when mail is off; on success the attachment is erased; opt-in is separate; a retry sends once', async () => {
  const off = await setup(); assert.equal((await off.browser().call('POST', 'report-email', { email: 'a@x.com', draft: sampleDraft() })).status, 503)
  const s = await setup({ PLAN_RESEND_API_KEY: 'k', PLAN_MAIL_FROM: 'HWR <a@b.c>' }); const f = globalThis.fetch; let calls = 0; let up = false
  globalThis.fetch = (async (u: any, i: any) => { calls++; assert.ok(i.headers['Idempotency-Key']); return new Response('{}', { status: up ? 200 : 500 }) }) as any
  try {
    assert.equal((await s.browser().call('POST', 'report-email', { email: 'a@x.com', draft: sampleDraft() })).body.status, 'retrying'); assert.equal((await s.db.query(`select 1 from plan_consents`)).rows.length, 0)
    up = true; await s.browser().call('GET', 'cron', undefined, { authorization: 'Bearer cron-secret' }); await s.browser().call('GET', 'cron', undefined, { authorization: 'Bearer cron-secret' }); assert.equal(calls, 2)
    const m = (await s.db.query(`select status,payload from plan_mail`)).rows[0]; assert.equal(m.status, 'sent'); assert.equal(m.payload, null)
    await s.browser().call('POST', 'report-email', { email: 'a@x.com', draft: sampleDraft(), marketing: true }); assert.equal((await s.db.query(`select 1 from plan_consents`)).rows.length, 1)
  } finally { globalThis.fetch = f }
})
test('follow-ups: need consent, spaced, capped, stop on unsubscribe and for complete owners', async () => {
  const s = await setup({ PLAN_FOLLOWUPS_ENABLED: 'yes', PLAN_POSTAL_ADDRESS: 'PO Box 1' }); const c = s.deps.config; const t0 = Date.now(); const at = (h: number) => new Date(t0 + h * 3600e3)
  await s.db.query(`insert into plan_customers(id,email) values('c1','a@x.com'),('c2','b@x.com')`); await s.db.query(`insert into plan_mail(dedupe,customer_id,template,to_email,status,sent_at) values('r1','c1','report','a@x.com','sent',now()),('r2','c2','report','b@x.com','sent',now())`)
  await s.db.query(`insert into plan_consents(customer_id,purpose,text_version) values('c1','marketing_email','v')`)
  assert.equal(await queueFollowups(s.db, c, at(1)), 0); assert.equal(await queueFollowups(s.db, c, at(3)), 1); assert.equal(await queueFollowups(s.db, c, at(4)), 0); assert.equal(await queueFollowups(s.db, c, at(31)), 1)
  const m = (await s.db.query(`select payload,customer_id from plan_mail where commercial`)).rows; assert.ok(m.every((x) => x.customer_id === 'c1')); assert.match(render('free_1', m[0].payload, c).text, /Unsubscribe[\s\S]*PO Box 1/)
  const u = `unsubscribe?t=${m[0].payload.unsubscribe}`; await s.browser().call('GET', u); assert.equal((await s.db.query(`select 1 from plan_consents where withdrawn_at is null`)).rows.length, 1)
  await s.browser().call('POST', u); assert.equal(await queueFollowups(s.db, c, at(61)), 0)
  const off = await setup(); assert.equal(await queueFollowups(off.db, off.deps.config), 0)
})
test('missed webhook is reconciled', async () => {
  const s = await setup(); const r = await s.browser().buy('venue', 900); s.stripe.pay(r.body.url.split('/').pop(), 'z@x.com'); await s.db.query(`update plan_orders set created_at=now()-interval '1 hour'`)
  assert.deepEqual(await reconcile(s.db, s.stripe as any, s.deps.config), { paid: 1 })
})
test('events: allow-list only, DNT respected, private fields dropped, last paid click gets the first order and its upgrades', async () => {
  const s = await setup(); const b = s.browser(); assert.equal((await b.call('POST', 'event', { name: 'Purchase' })).status, 400)
  assert.equal((await b.call('POST', 'event', { name: 'landing_view' }, { dnt: '1' })).body.recorded, false)
  await b.call('POST', 'event', { name: 'landing_view', attribution: { utm_content: 'A3', budget: '25000', email: 'q@x.com' } }); await b.call('POST', 'event', { name: 'offer_view', attribution: { utm_content: 'A5' } })
  assert.doesNotMatch(JSON.stringify((await s.db.query(`select * from plan_events`)).rows), /25000|q@x\.com/)
  await b.call('POST', 'event', { name: 'landing_view', attribution: { utm_content: 'A3' } })
  await s.complete(b, 'venue', 900, 'v@x.com', { attribution: { utm_content: 'A3' } }); await s.complete(b, 'planner', 4000, 'v@x.com', { attribution: { utm_content: 'A4' } }) // a later ad does not take over the buyer
  const a = await b.call('GET', 'admin?format=json&spend_A3=20&spend_A4=10', undefined, { authorization: `Bearer ${'a'.repeat(30)}` }); const [a3] = a.body.creatives.filter((x: any) => x.creative === 'A3'); const [a4] = a.body.creatives.filter((x: any) => x.creative === 'A4')
  assert.deepEqual([a3.buyers, a3.orders, a3.sales, a3.roas, a3.cac], [1, 2, 4900, 2.45, 2000]); assert.equal(a4.cac, null); assert.equal((await b.call('GET', 'admin')).status, 401)
})
test('cross-site posts, bad JSON and unknown routes are refused', async () => {
  const s = await setup(); const b = s.browser(); assert.equal((await b.call('POST', 'checkout', {}, { origin: 'https://evil.test' })).status, 403); assert.equal((await b.call('POST', 'checkout', '{')).status, 400)
  assert.equal((await b.call('GET', 'constructor')).status, 404); assert.equal((await b.call('GET', 'cron')).status, 401)
})
