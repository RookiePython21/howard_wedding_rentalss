import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { setup } from './helpers.js'
import { goodHour, maySend, queueEraseNotices, queueFollowups } from '../../server/plan/followups.js'
import { drainMail, render } from '../../server/plan/mail.js'
import { mailHtml } from '../../server/plan/mailhtml.js'
import { NOTICE_VERSION } from '../../src/plan/notice.js'
import { SUBJECTS } from '../../src/plan/subjects.js'
import { subjectTest } from '../../server/plan/admin.js'
import { newWorkspace } from '../../src/plan/workspace.js'

const T0 = Date.parse('2027-01-11T16:00:00Z') // Monday, 10 am Central
const at = (h: number) => new Date(T0 + h * 3600e3)
const vendor = (low: number | null, unit = 'per_guest') => ({ name: 'V', town: 'T', state: 'KY', website: 'https://v.test', phone: null, price: null, covers: null, pricePage: null, low, high: null, unit })
async function shop(env: Record<string, string> = {}) {
  const s = await setup({ PLAN_FOLLOWUPS_ENABLED: 'yes', PLAN_POSTAL_ADDRESS: 'PO Box 1', PLAN_RESEND_API_KEY: 'k', PLAN_MAIL_FROM: 'HWR <a@b.c>', ...env }), c = s.deps.config, mails: any[] = [], f = globalThis.fetch
  globalThis.fetch = (async (_: any, i: any) => { mails.push(JSON.parse(i.body)); return new Response(JSON.stringify({ id: `m${mails.length}` })) }) as any
  const person = async (id: string, o: { consent?: string | null; state?: string; cats?: string[]; date?: string; vendors?: any[] } = {}) => {
    await s.db.query(`insert into plan_customers(id,email) values($1,$2)`, [id, `${id}@x.com`]); await s.db.query(`insert into plan_sessions(id_hash) values($1)`, [`s-${id}`])
    const cats = o.cats ?? ['venues', 'caterers'], state = o.state ?? 'TN'
    await s.db.query(`insert into plan_budgets(id,customer_id,session_hash,town,state,guests,categories,status,created_at,sent_at,wedding_date,result) values($1,$2,$3,'Cookeville',$4,120,$5,'sent',$6,$6,$7,$8)`, [`b-${id}`, id, `s-${id}`, state, JSON.stringify(cats), at(0), o.date ?? null, JSON.stringify({ town: 'Cookeville', state, guests: 120, checkedOn: '2027-01-11', rows: cats.map((category) => ({ category, vendors: category === 'caterers' ? (o.vendors ?? [vendor(24), vendor(18.5), vendor(2000, 'flat')]) : [] })) })])
    if (o.consent !== null) await s.db.query(`insert into plan_consents(customer_id,purpose,text_version,granted_at) values($1,'marketing_email',$2,$3)`, [id, o.consent ?? NOTICE_VERSION, at(0)])
  }
  const order = (id: string, who: string, status: string, h: number, o: any = {}) => s.db.query(`insert into plan_orders(id,customer_id,session_hash,idempotency_key,target,currency,subtotal_cents,status,return_path,created_at,paid_at,refunded_cents) values($1,$2,$3,$1,'budget','usd',2700,$4,'/plan/budget-planner',$5,$6,$7)`, [id, status === 'paid' ? who : null, `s-${who}`, status, at(h), status === 'paid' ? at(h) : null, o.refunded ?? 0])
  const own = async (id: string, who: string, h: number) => { await order(id, who, 'paid', h); await s.db.query(`insert into plan_entitlements(order_id,customer_id,tier,status) values($1,$2,'budget','active')`, [id, who]) }
  /** One scheduled run at hour h: queue, then the last check, then send. */
  const run = async (h: number) => { const n = mails.length; await queueFollowups(s.db, c, at(h)); await s.db.query(`update plan_mail set created_at=$1 where status='queued' and commercial and created_at > $1::timestamptz + interval '1 minute' or (commercial and status='queued' and created_at < '2027-01-01')`, [at(h)]); await drainMail(s.db, c, 20, undefined, (m) => maySend(s.db, c, m, at(h))); await s.db.query(`update plan_mail set sent_at=$1 where status='sent' and sent_at < '2027-01-01'`, [at(h)]); return mails.slice(n) }
  /** A paid tier, an unpaid website checkout, and a planner that has been used. */
  const buys = async (id: string, who: string, tier: string, h: number) => { await own(id, who, h); await s.db.query(`update plan_orders set target=$2 where id=$1`, [id, tier]); await s.db.query(`update plan_entitlements set tier=$2 where order_id=$1`, [id, tier]) }
  const leaves = async (id: string, who: string, h: number) => { await order(id, who, 'expired', h); await s.db.query(`update plan_orders set target='website' where id=$1`, [id]) }
  const uses = async (id: string, date = '') => { const w = newWorkspace({ today: '2027-01-11', date }); await s.db.query(`insert into plan_workspaces(order_id,data) values($1,$2)`, [id, JSON.stringify({ ...w, tasks: [{ id: 'x1', label: 'Call venue', due: '', done: false }] })]) }
  return { ...s, c, mails, person, order, own, buys, leaves, uses, run, end: () => { globalThis.fetch = f } }
}
/** Which email it is, from its subject. Either version counts. */
const idOf = (m: any) => Object.entries(SUBJECTS).find(([, v]) => (v as readonly string[]).includes(m.subject))?.[0]
const subjects = (m: any[]) => m.map(idOf)

test('three emails in order, once each, with the couple’s own numbers', async () => {
  const s = await shop({ PLAN_REPLY_TO: 'replies@x.com' }); try {
    await s.person('a'); assert.equal((await s.run(3)).length, 0)
    const [t1] = await s.run(4); assert.equal(idOf(t1), 't1'); assert.match(t1.text, /near Cookeville was \$18\.50\..*about \$185,/); assert.doesNotMatch(t1.text, /a few days ago/)
    assert.equal((await s.run(5)).length, 0); assert.deepEqual(subjects(await s.run(48)), ['t2']); assert.deepEqual(subjects(await s.run(96)), ['t3'])
    for (const h of [97, 120, 240, 500]) assert.equal((await s.run(h)).length, 0)
    for (const m of s.mails) { assert.equal(m.reply_to, 'replies@x.com'); assert.match(m.text, /Unsubscribe: https[\s\S]*PO Box 1/); assert.match(m.html, /PO Box 1/); assert.ok(m.headers['List-Unsubscribe-Post']); assert.equal(m.preview, undefined); assert.doesNotMatch(m.text + m.html, /undefined|NaN|null/) }
  } finally { s.end() }
})
test('no per-guest price near them: a labeled example. No venue asked for: the catering version', async () => {
  const s = await shop(); try { await s.person('a', { cats: ['caterers'], vendors: [vendor(2000, 'flat')] }); assert.match((await s.run(4))[0].text, /Say dinner costs \$50/); assert.deepEqual(subjects(await s.run(48)), ['t2-catering']) } finally { s.end() }
})
test('only people who agreed; the ones from before join only when enrolled by hand', async () => {
  const s = await shop(); try {
    await s.person('no', { consent: null }); await s.person('old', { consent: '2026-12-22: old words' }); await s.person('new'); assert.deepEqual((await s.run(4)).map((m) => m.to[0]), ['new@x.com'])
    await s.db.query(`insert into plan_enrollments values('old','existing',$1)`, [at(4)]); const [m] = await s.run(8); assert.deepEqual(m.to, ['old@x.com']); assert.match(m.text, /You asked us for a wedding budget near Cookeville a few days ago/)
  } finally { s.end() }
})
test('sending hours follow the wedding state', async () => {
  assert.equal(goodHour('NY', new Date('2027-01-11T14:00:00Z')), true); assert.equal(goodHour('CA', new Date('2027-01-11T16:59:00Z')), false); assert.equal(goodHour('CA', new Date('2027-01-11T17:00:00Z')), true); assert.equal(goodHour('NY', new Date('2027-01-12T00:00:00Z')), false); assert.equal(goodHour(null, new Date('2027-01-11T15:00:00Z')), true); assert.equal(goodHour('KY', new Date('2027-01-11T05:00:00Z')), false)
  const s = await shop(); try { await s.person('ny', { state: 'NY' }); assert.equal((await s.run(9)).length, 0); assert.equal((await s.run(23)).length, 1) } finally { s.end() } // 8 pm, then 10 am in New York
})
test('a purchase, unsubscribe or stop just before sending cancels a queued email', async () => {
  for (const what of ['buy', 'unsubscribe', 'suppress', 'off'] as const) {
    const s = await shop(); try {
      await s.person('a'); await queueFollowups(s.db, s.c, at(4)); await s.db.query(`update plan_mail set created_at=$1`, [at(4)]); const m = (await s.db.query(`select * from plan_mail`)).rows[0]
      if (what === 'buy') await s.own('o1', 'a', 4); if (what === 'suppress') await s.db.query(`insert into plan_suppressed values('a@x.com','complained')`)
      if (what === 'unsubscribe') { const u = `unsubscribe?t=${m.payload.unsubscribe}`; await s.browser().call('GET', u); assert.equal((await s.db.query(`select status from plan_mail`)).rows[0].status, 'queued'); await s.browser().call('POST', u) }
      const c = what === 'off' ? { ...s.c, followupsEnabled: false } : s.c
      await drainMail(s.db, c, 20, undefined, (x) => maySend(s.db, c, x, at(4))); assert.equal(s.mails.length, 0, what); assert.equal((await s.db.query(`select status from plan_mail`)).rows[0].status, what === 'off' ? 'queued' : 'canceled', what)
      await drainMail(s.db, s.c); assert.equal(s.mails.length, 0) // never without the check
    } finally { s.end() }
  }
})
test('stopped checkout: found through the browser, one email after a day, then the series carries on', async () => {
  const s = await shop(); try {
    await s.person('a'); await s.order('o1', 'a', 'expired', 1); assert.equal((await s.run(4)).length, 0); assert.equal((await s.run(24)).length, 0)
    const [r] = await s.run(25); assert.equal(idOf(r), 'r1'); assert.equal((await s.run(50)).length, 0); assert.deepEqual(subjects(await s.run(74)), ['t1'])
  } finally { s.end() }
})
test('buyers get no offers: one nudge if the planner is unused, nothing if it is, nothing after a refund', async () => {
  const s = await shop(); try {
    for (const id of ['idle', 'busy', 'back']) await s.person(id)
    await s.own('o1', 'idle', 0); await s.own('o2', 'busy', 0); await s.order('o3', 'back', 'refunded', 0, { refunded: 2700 })
    const w = newWorkspace({ today: '2027-01-11' }); await s.db.query(`insert into plan_workspaces(order_id,data) values('o1',$1),('o2',$2)`, [JSON.stringify(w), JSON.stringify({ ...w, tasks: [{ id: 'x1', label: 'Call venue', due: '', done: false }] })])
    assert.equal((await s.run(24)).length, 0); const got = await s.run(48); assert.deepEqual(got.map((m) => [m.to[0], idOf(m)]), [['idle@x.com', 'a1']]); assert.equal((await s.run(120)).length, 0)
  } finally { s.end() }
})
test('a past wedding date or an old sign-up gets nothing', async () => {
  const s = await shop(); try { await s.person('past', { date: '2027-01-01' }); assert.equal((await s.run(4)).length, 0); await s.person('late'); assert.equal((await s.run(241)).length, 0) } finally { s.end() }
})
test('the page: the notice signs people up, unsubscribed people stay off, the budget email says so', async () => {
  const s = await shop({ PLAN_BUDGET_DAILY_USD: '50' }); s.deps.findVendors = async () => [vendor(20)] as any
  const ask = (email: string, x: object = {}) => s.browser().call('POST', 'budget', { town: 'Salem', state: 'IL', guests: 50, budget: 5000, categories: ['caterers'], email, ...x }), consents = async (e: string) => (await s.db.query(`select k.* from plan_consents k join plan_customers c on c.id=k.customer_id where email=$1`, [e])).rows
  try {
    await ask('n@x.com', { notice: NOTICE_VERSION }); await ask('cached@x.com'); await ask('wrong@x.com', { notice: 'something' }); await s.settled(); assert.equal((await consents('n@x.com')).length, 1); assert.equal((await consents('cached@x.com')).length + (await consents('wrong@x.com')).length, 0)
    const m = s.mails.find((x) => x.to[0] === 'n@x.com'); assert.match(m.text, /planning tips and offers\.\nUnsubscribe: https/); assert.match(m.html, /Unsubscribe<\/a>/); assert.doesNotMatch(s.mails.find((x) => x.to[0] === 'cached@x.com').text, /Unsubscribe/)
    await s.browser().call('POST', `unsubscribe?t=${/unsubscribe\?t=(\S+)/.exec(m.text)![1]}`); await ask('n@x.com', { notice: NOTICE_VERSION }); await s.settled(); assert.equal((await consents('n@x.com')).filter((k) => !k.withdrawn_at).length, 0)
  } finally { s.end() }
})
test('bounces and complaints: signature checked, sales emails stop, the owner hears about a bounced budget', async () => {
  const key = Buffer.from('k'.repeat(24)).toString('base64'), s = await shop({ PLAN_RESEND_WEBHOOK_SECRET: `whsec_${key}`, PLAN_ALERT_EMAIL: 'owner@x.com' }); try {
    await s.person('a'); await s.db.query(`insert into plan_mail(dedupe,customer_id,template,to_email,status,provider_id) values('budget:b-a','a','budget','a@x.com','sent','p1')`)
    const post = (type: string, data: object, bad = false) => { const raw = JSON.stringify({ type, data }), t = String(Math.floor(Date.now() / 1000)); return s.browser().call('POST', 'mail-events', raw, { 'svix-id': 'i', 'svix-timestamp': t, 'svix-signature': `v1,${createHmac('sha256', Buffer.from(bad ? 'eA==' : key, 'base64')).update(`i.${t}.${raw}`).digest('base64')}` }) }
    assert.equal((await post('email.bounced', { email_id: 'p1' }, true)).status, 400); assert.equal((await s.browser().call('POST', 'mail-events', '{}')).status, 400)
    await post('email.delivered', { email_id: 'p1' }); assert.equal((await s.db.query(`select delivery from plan_mail`)).rows[0].delivery, 'delivered')
    await post('email.bounced', { email_id: 'p1', bounce: { type: 'Permanent' } }); await post('email.bounced', { email_id: 'p1', bounce: { type: 'Permanent' } })
    assert.equal((await s.db.query(`select 1 from plan_suppressed`)).rows.length, 1); assert.deepEqual((await s.db.query(`select to_email from plan_mail where template='late'`)).rows, [{ to_email: 'owner@x.com' }]); assert.equal(await queueFollowups(s.db, s.c, at(4)), 0)
  } finally { s.end() }
})
test('erase notice: only people who never agreed, once, near day 25, with no offer', async () => {
  const s = await shop(); try {
    for (const [id, consent] of [['no', null], ['yes', NOTICE_VERSION]] as const) await s.person(id, { consent }); await s.db.query(`update plan_budgets set created_at=now()-interval '24 days'`); assert.equal(await queueEraseNotices(s.db, s.c), 0)
    await s.db.query(`update plan_budgets set created_at=now()-interval '26 days'`); assert.equal(await queueEraseNotices(s.db, s.c), 1); assert.equal(await queueEraseNotices(s.db, s.c), 0)
    const m = (await s.db.query(`select * from plan_mail`)).rows[0], r = render('erase', m.payload, s.c); assert.equal(m.to_email, 'no@x.com'); assert.equal(m.commercial, false); assert.doesNotMatch(r.text, /\$|planner/i); assert.match(mailHtml(r, 'https://shop.test'), /Run a new free budget<\/a>/)
  } finally { s.end() }
})
test('switched off: nothing is queued', async () => { const s = await shop({ PLAN_FOLLOWUPS_ENABLED: '' }); try { await s.person('a'); assert.equal(await queueFollowups(s.db, s.c, at(4)), 0); assert.equal(await queueEraseNotices(s.db, s.c), 0) } finally { s.end() } })

const SELL = { PLAN_WEBSITE_SALES: 'yes' }
test('planner buyers: three website emails counted from first use, at the upgrade price, then silence', async () => {
  const s = await shop(SELL); try {
    await s.person('a'); await s.own('o1', 'a', 0); await s.uses('o1')
    assert.equal((await s.run(1)).length, 0); assert.equal((await s.run(24)).length, 0) // first seen in use at hour 1
    const [c1] = await s.run(25); assert.equal(idOf(c1), 'c1'); assert.match(c1.text, /\$27 you already paid comes off, so it's \$52 more/); assert.match(c1.text, /plan\/website\?utm_source=hwr&utm_medium=email&utm_campaign=website&utm_content=c1/); assert.match(c1.text, /access\?next=\/plan\/website/)
    assert.deepEqual(subjects(await s.run(73)), ['c2']); assert.deepEqual(subjects(await s.run(121)), ['c3'])
    for (const h of [145, 200, 300, 600]) assert.equal((await s.run(h)).length, 0)
    for (const m of s.mails) { assert.doesNotMatch(m.text + m.html, /undefined|NaN|null/); assert.match(m.text, /Unsubscribe: https[\s\S]*PO Box 1/); assert.ok(m.headers['List-Unsubscribe-Post']) }
  } finally { s.end() }
})
test('website emails stop: not for sale, not used, already bought, refunded, or a wedding after hosting ends', async () => {
  const off = await shop(); try { await off.person('a'); await off.own('o1', 'a', 0); await off.uses('o1'); await off.run(1); assert.equal((await off.run(25)).length, 0) } finally { off.end() }
  const s = await shop(SELL); try {
    for (const id of ['bought', 'back', 'late']) { await s.person(id); await s.own(`o-${id}`, id, 0); await s.uses(`o-${id}`, id === 'late' ? '2028-10-01' : '') }
    await s.run(1); await s.buys('w1', 'bought', 'website', 2); await s.db.query(`update plan_orders set refunded_cents=2700, status='refunded' where id='o-back'`)
    assert.equal((await s.run(25)).length, 0); assert.deepEqual((await s.run(73)).map((m) => m.to[0]), ['bought@x.com']); assert.equal(idOf(s.mails[0]), 'w1-new')
  } finally { s.end() }
})
test('a wedding under 90 days away gets the other third email', async () => {
  const s = await shop(SELL); try { await s.person('a'); await s.own('o1', 'a', 0); await s.uses('o1', '2027-03-20'); for (const h of [1, 25, 73]) await s.run(h); assert.deepEqual(subjects(await s.run(121)), ['c3-soon']) } finally { s.end() }
})
test('stopped website checkout: one email with the right price, for new people and planner buyers', async () => {
  const s = await shop(SELL); try {
    await s.person('new'); await s.leaves('o1', 'new', 1); await s.person('has'); await s.own('o2', 'has', 0); await s.leaves('o3', 'has', 1); assert.equal((await s.run(24)).length, 0)
    const got = await s.run(25), text = (who: string) => got.find((m) => m.to[0] === `${who}@x.com`).text; assert.equal(got.length, 2)
    assert.match(text('new'), /It's \$79, one time/); assert.doesNotMatch(text('new'), /comes off/); assert.match(text('has'), /it's \$52 more/); assert.match(text('has'), /within 30 days/)
  } finally { s.end() }
})
test('the price is worked out again just before sending', async () => {
  const s = await shop(SELL); try {
    await s.person('a'); await s.leaves('o1', 'a', 1); await queueFollowups(s.db, s.c, at(25)); await s.db.query(`update plan_mail set created_at=$1`, [at(25)]); await s.own('o2', 'a', 25)
    await drainMail(s.db, s.c, 20, undefined, (m) => maySend(s.db, s.c, m, at(25))); assert.match(s.mails[0].text, /it's \$52 more/)
  } finally { s.end() }
})
test('website owners: one nudge at 48 hours if never published, no offers', async () => {
  const s = await shop(SELL); try {
    const site = (id: string, live: Date | null) => s.db.query(`insert into plan_sites(id,order_id,slug,draft,live_at,expires_at) values($1,$2,$1,'{}',$3,$4)`, [`s-${id}`, `w-${id}`, live, at(9000)])
    for (const id of ['none', 'draft', 'live']) { await s.person(id); await s.buys(`w-${id}`, id, 'website', 0) } await site('draft', null); await site('live', at(5))
    assert.equal((await s.run(47)).length, 0); const got = Object.fromEntries((await s.run(48)).map((m) => [m.to[0], idOf(m)])); assert.deepEqual(got, { 'none@x.com': 'w1-new', 'draft@x.com': 'w1' })
    for (const h of [72, 120, 200]) assert.equal((await s.run(h)).length, 0); assert.doesNotMatch(s.mails.map((m) => m.text).join(), /\$/)
  } finally { s.end() }
})
test('launch news: once, only for people who signed up before the website and finished the first series', async () => {
  const s = await shop(SELL); try {
    await s.person('a'); for (const h of [4, 48, 96, 144, 200]) await s.run(h); assert.equal(s.mails.length, 3) // signed up after the launch
    await s.db.query(`delete from plan_mail`); await s.db.query(`update plan_enrollments set started_at='2026-12-26T06:00:00Z'`)
    for (const [t, h] of [['t1', -200], ['t2', -150], ['t3', -46]] as const) await s.db.query(`insert into plan_mail(dedupe,customer_id,template,to_email,status,commercial,sent_at) values($1,'a',$2,'a@x.com','sent',true,$3)`, [`${t}:a`, t, at(h)])
    assert.equal((await s.run(0)).length, 0); const got = await s.run(3); assert.deepEqual(subjects(got), ['news']); assert.match(got[0].text, /It's \$79, one time, with our budget planner included/); assert.equal((await s.run(75)).length, 0)
  } finally { s.end() }
})
test('a canceled email does not block the series', async () => {
  const s = await shop(); try { await s.person('a'); await s.db.query(`insert into plan_mail(dedupe,customer_id,template,to_email,status,commercial) values('t1:a','a','t1','a@x.com','canceled',true)`); assert.equal((await s.run(4)).length, 1) } finally { s.end() }
})
test('subject test: an even split, one body, and opens, clicks, purchases and unsubscribes land on the right version', async () => {
  const s = await shop(); try {
    for (let i = 0; i < 6; i++) await s.person(`p${i}`)
    const got = await s.run(4); assert.equal(got.length, 6)
    for (const v of SUBJECTS.t1) assert.equal(got.filter((m) => m.subject === v).length, 3, v)
    const plain = (m: any) => m.text.replace(/utm_content=\S+|unsubscribe\?t=\S+/g, ''); assert.equal(new Set(got.map(plain)).size, 1)
    const b = got.find((m) => m.subject === SUBJECTS.t1[1]), who = b.to[0].split('@')[0], dot = /api\/plan\/(seen\?m=[\w.-]+)/.exec(b.html)![1], term = /utm_content=t1-b&utm_term=(m\d+)/.exec(b.text)![1]
    assert.doesNotMatch(b.text, new RegExp(`utm_[^\\s]*${who}`))
    const r = await s.browser().call('GET', dot); assert.equal(r.headers.get('content-type'), 'image/gif'); await s.browser().call('GET', dot); await s.browser().call('GET', 'seen?m=made.up')
    const br = s.browser(); for (let i = 0; i < 2; i++) await br.call('POST', 'event', { name: 'landing_view', route: '/plan/budget-planner', attribution: { utm_source: 'hwr', utm_medium: 'email', utm_content: 't1-b', utm_term: term } })
    await s.own('o1', who, 5); await s.db.query(`update plan_consents set withdrawn_at=$2 where customer_id=$1`, [who, at(6)])
    const [ra, rb] = await subjectTest(s.db)
    assert.deepEqual([rb.version, rb.sent, rb.opened, rb.clicked, rb.bought, rb.unsubscribed], ['b', 3, 1, 1, 1, 1]); assert.deepEqual([ra.version, ra.sent, ra.opened, ra.clicked, ra.bought, ra.unsubscribed], ['a', 3, 0, 0, 0, 0])
  } finally { s.end() }
})
test('every subject fits, is a question, and invents nobody', () => { for (const v of Object.values(SUBJECTS).flat()) { assert.ok(v.length <= 66, v); assert.match(v, /\?$/) } assert.equal(new Set(Object.values(SUBJECTS).flat()).size, 28) })
