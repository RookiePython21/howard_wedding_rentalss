import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setup } from './helpers.js'
import { blankSite, countReplies, csv, hostedUntil, isClosed, labelFor, mergeSeating, nameKey, nextStep, parseGuestText, parseSite, replyCost, slugFor, type Household } from '../../src/plan/site.js'
import { queueSiteMail } from '../../server/plan/sites.js'
import { newWorkspace } from '../../src/plan/workspace.js'
import { samplePlan } from '../../src/plan/samplePlan.js'

const ON = { PLAN_WEBSITE_SALES: 'yes', PLAN_RESEND_API_KEY: 'k', PLAN_MAIL_FROM: 'HWR <a@b.c>' }
const SITE = blankSite({ a: 'Emma', b: 'Jack', date: '2099-10-09', time: '16:30', place: 'Smith Barn', address: '12 Hidden Lane, Whitesville, KY', meals: ['Chicken', 'Vegetarian'], deadline: '2099-09-01' })
async function shop(env: Record<string, string> = {}) {
  const s = await setup({ ...ON, ...env }), f = globalThis.fetch, mails: any[] = []
  globalThis.fetch = (async (_: any, i: any) => { mails.push(JSON.parse(i.body)); return new Response(JSON.stringify({ id: `m${mails.length}` })) }) as any
  return { ...s, mails, end: () => { globalThis.fetch = f } }
}
/** Buys, sets up, adds guests and publishes. */
async function live(s: Awaited<ReturnType<typeof shop>>, email = 'bride@x.com', content = SITE, guests = 'John and Jane Smith +1\nAna Garcia\nBob Lee & Sue Lee') {
  const b = s.browser(), { order } = await s.complete(b, 'website', 7900, email)
  let r = (await b.call('POST', 'site-start', { draft: content })).body.site
  if (guests) r = (await b.call('POST', 'site-guests', { op: 'add', households: parseGuestText(guests).households })).body.site
  r = (await b.call('POST', 'site-publish', { on: true })).body.site
  const yes = (h: any, extra: any = {}) => ({ slug: r.slug, rev: h.rev, people: h.people.filter((p: any) => !p.plus).map((p: any) => ({ id: p.id, reply: 'yes', meal: 'Chicken' })), plus: [], ...extra })
  return { b, order, site: r, yes, get: async () => (await b.call('GET', 'site')).body.site }
}

test('pasted guest lists: shared last names, plus-ones, titles, labels, bullets', () => {
  const p = (t: string) => parseGuestText(t).households.map((h) => [h.label, h.people, h.plusMax])
  assert.deepEqual(p('John and Jane Smith'), [['John & Jane Smith', ['John Smith', 'Jane Smith'], 0]])
  assert.deepEqual(p('1. Emma Jones +1\n- Ana Garcia and guest\n\nBob Lee, plus one'), [['Emma Jones', ['Emma Jones'], 1], ['Ana Garcia', ['Ana Garcia'], 1], ['Bob Lee', ['Bob Lee'], 1]])
  assert.deepEqual(p('The Garcias: Ana, Luis, Mia Garcia'), [['The Garcias', ['Ana Garcia', 'Luis Garcia', 'Mia Garcia'], 0]]); assert.deepEqual(p('Mr. and Mrs. Bob Jones'), [['Bob Jones', ['Bob Jones'], 1]])
  assert.deepEqual(p('Emma Guest'), [['Emma Guest', ['Emma Guest'], 0]]); assert.deepEqual(p('Anderson Brand\tSandy Grand'), [['Anderson Brand & Sandy Grand', ['Anderson Brand', 'Sandy Grand'], 0]])
  assert.equal(parseGuestText('Smith Family\nGrandma').warnings.length, 2); assert.equal(labelFor(['A Lee', 'B Lee', 'C Lee']), 'The Lee family')
  assert.equal(nameKey('Dr. José  O’Brien Jr.'), nameKey('jose obrien')); assert.notEqual(nameKey('Jo Smith'), nameKey('Joe Smith'))
})
test('counts, csv safety, addresses, hosting date and deadline', () => {
  const P = (name: string, reply: any, meal = '', diet = '') => ({ id: name, name, plus: false, reply, meal, diet }), hs = [{ id: 'h', label: 'L', plusMax: 2, rev: 1, textedAt: null, repliedAt: null, code: '', people: [P('A', 'yes', 'Chicken', 'nuts'), P('B', 'yes'), P('C', 'no'), P('D', null)] }] as Household[]
  const n = countReplies(hs, ['Chicken', 'Fish']); assert.deepEqual([n.invited, n.yes, n.no, n.waiting, n.plusOpen, n.noMeal, n.meals], [4, 2, 1, 1, 2, 1, [['Chicken', 1], ['Fish', 0]]])
  assert.match(csv([['=1+1', '@x', 'a,"b"']]), /'=1\+1,'@x,"a,""b"""/); assert.equal(slugFor('Émma Rose', 'Jack'), 'emma-and-jack')
  assert.equal(hostedUntil(new Date('2026-12-26T12:00:00Z')).toISOString().slice(0, 10), '2028-06-26'); assert.equal(hostedUntil(new Date('2026-08-31T12:00:00Z')).toISOString().slice(0, 10), '2028-02-29')
  assert.equal(isClosed({ deadline: '2027-09-01', date: '' }, new Date('2027-09-02T09:00:00Z')), false); assert.equal(isClosed({ deadline: '2027-09-01', date: '' }, new Date('2027-09-02T11:00:00Z')), true)
  const w = samplePlan(), c = replyCost(w, hs); assert.deepEqual([c.yes, c.most], [2, 5]); assert.ok(c.ifMost >= c.ifYes)
  assert.equal(parseSite({ registry: [{ label: 'x', url: 'javascript:alert(1)' }], theme: 'evil', photo: '../x', date: 'soon' }).theme, 'garden')
})
test('do this next: one clear step at each stage', () => {
  const w = newWorkspace({ today: '2027-01-01', date: '2027-10-09', guests: 100 }), h = (reply: any, texted = true): Household => ({ id: 'h', label: 'L', plusMax: 0, rev: 1, textedAt: texted ? 'x' : null, repliedAt: reply ? 'x' : null, code: '', people: [{ id: '1', name: 'A B', plus: false, reply, meal: '', diet: '' }] })
  const t = (today: string, o: any) => nextStep(w, o && { published: true, content: SITE, households: [], ...o, }, today).title
  assert.equal(nextStep({ ...w, date: '' }, null, '2027-01-01').title, 'Set your wedding date'); assert.equal(nextStep(w, null, '2027-01-01').title, 'Choose your venue first')
  const c = { ...SITE, date: '2027-10-09', deadline: '2027-09-01' }
  assert.equal(t('2027-01-01', { content: { ...c, a: '' } }), 'Add your names'); assert.equal(t('2027-01-01', { content: c }), 'Add your guest list'); assert.match(t('2027-01-01', { content: c, households: [h(null)], published: false }), /ready to check/)
  assert.match(t('2027-05-01', { content: c, households: [h(null, false)] }), /1 household has not been invited/); assert.match(t('2027-09-05', { content: c, households: [h(null)] }), /1 guest has not replied/); assert.match(t('2027-09-25', { content: c, households: [h('yes')] }), /1 guests are coming/)
  assert.equal(t('2027-10-09', { content: c }), 'Today is the day'); assert.equal(t('2027-10-12', { content: c }), 'Congratulations!')
})
test('price and credit: $79 new, $52 after the planner; old products can be retired; off by default', async () => {
  let s = await shop({ PLAN_WEBSITE_SALES: '' }); try { assert.equal((await s.browser().buy('website', 7900)).status, 410) } finally { s.end() }
  s = await shop({ PLAN_OLD_PRODUCTS: 'off' }); try {
    for (const t of ['venue', 'planner', 'complete']) assert.equal((await s.browser().buy(t, 900)).status, 410)
    const b = s.browser(); await s.complete(b, 'budget', 2700, 'a@x.com'); assert.equal((await b.call('GET', 'site')).status, 401); assert.equal((await b.buy('website', 7900)).body.quote.dueCents, 5200)
    const { s: ses } = await s.complete(b, 'website', 5200, 'a@x.com'); assert.match(ses.params.custom_text.submit.message, /hosted until .* It does not renew\. Not happy .*30 days/); const me = (await b.call('GET', 'me')).body; assert.equal(me.tier, 'website'); assert.deepEqual(me.forSale, ['budget', 'website']); assert.equal((await b.call('GET', 'files')).body.files.length, 3)
    assert.equal((await b.call('GET', 'plan')).status, 200); assert.match(s.mails.at(-1).text, /ready to set up[\s\S]*my-plan#website[\s\S]*three steps/)
  } finally { s.end() }
})
test('drafts stay private until published; unpublish and refund close the site; the planner stays', async () => {
  const s = await shop(); try {
    const { b, site, order } = await live(s), g = s.browser(); assert.equal(site.slug, 'emma-and-jack')
    let p = await g.visit('/w/emma-and-jack'); assert.equal(p.status, 200); assert.match(p.text, /Emma[\s\S]*Jack[\s\S]*4:30 PM[\s\S]*Smith Barn/); assert.match(p.headers.get('x-robots-tag')!, /noindex/); assert.match(p.headers.get('content-security-policy')!, /default-src 'none'/)
    await b.call('POST', 'site', { rev: site.rev, draft: { ...SITE, welcome: 'SECRET DRAFT' } }); assert.doesNotMatch((await g.visit('/w/emma-and-jack')).text, /SECRET/); assert.match((await b.call('GET', 'site-preview')).body, /SECRET DRAFT/)
    assert.equal((await b.call('POST', 'site', { rev: site.rev, draft: SITE })).body.code, 'changed'); await b.call('POST', 'site-publish', { on: true }); assert.match((await g.visit('/w/emma-and-jack')).text, /SECRET/)
    await b.call('POST', 'site-publish', { on: false }); assert.equal((await g.visit('/w/emma-and-jack')).status, 404); await b.call('POST', 'site-publish', { on: true })
    await s.db.query(`update plan_sites set expires_at=now()-interval '1 day'`); assert.equal((await g.visit('/w/emma-and-jack')).status, 404); assert.equal((await b.call('GET', 'site')).status, 200); await s.db.query(`update plan_sites set expires_at=now()+interval '1 day'`)
    await s.db.query(`update plan_entitlements set status='refunded' where order_id=$1`, [order]); assert.equal((await g.visit('/w/emma-and-jack')).status, 404); assert.equal((await b.call('GET', 'site')).status, 401); assert.equal((await s.browser().call('GET', 'site-preview')).status, 404)
  } finally { s.end() }
})
test('guest pages never carry other households, the budget or the draft', async () => {
  const s = await shop(); try {
    const { b, site } = await live(s), g = s.browser(), h = site.households[0]; await b.call('GET', 'plan')
    for (const path of ['/w/emma-and-jack', `/w/emma-and-jack/i/${h.code}`, '/w/emma-and-jack']) { const t = (await g.visit(path)).text; assert.doesNotMatch(t, /Garcia|Sue Lee|bride@x\.com|budget|vendor/i, path) }
    assert.match((await g.visit('/w/emma-and-jack')).text, /John Smith/); assert.doesNotMatch((await s.browser().visit('/w/emma-and-jack')).text, /John Smith/)
    const f = await s.browser().visit('w-find', { slug: site.slug, name: 'Ana Garcia' }); assert.doesNotMatch(JSON.stringify(f.body), /Smith|Lee|textedAt|code|label/)
  } finally { s.end() }
})
test('text link: reply, change it, stale copy, repeat send, new link cancels the old one', async () => {
  const s = await shop(); try {
    const { b, site, yes, get } = await live(s), g = s.browser(), h = site.households[0], hop = await g.visit(`/w/emma-and-jack/i/${h.code}`); assert.equal(hop.status, 302); assert.equal(hop.headers.get('location'), '/w/emma-and-jack#rsvp')
    assert.equal((await g.visit('w-rsvp', yes(h, { people: [{ id: h.people[0].id, reply: 'yes' }] }))).body.code, 'meal'); assert.equal((await g.visit('w-rsvp', yes(h, { people: [] }))).body.code, 'answer')
    const send = yes(h, { plus: [{ name: 'Pat Doe', meal: 'Vegetarian', diet: 'nuts' }] }), r = await g.visit('w-rsvp', send); assert.equal(r.status, 200); assert.equal(r.body.mine.people.length, 3); assert.equal((await g.visit('w-rsvp', send)).status, 200)
    let now = await get(); assert.deepEqual(countReplies(now.households, SITE.meals).meals, [['Chicken', 2], ['Vegetarian', 1]]); assert.equal((await s.db.query(`select 1 from plan_replies where who='guest'`)).rows.length, 1)
    assert.equal((await g.visit('w-rsvp', { ...send, plus: [] })).body.code, 'changed'); assert.equal((await g.visit('w-rsvp', { ...send, rev: r.body.mine.rev, plus: [{ name: 'a', meal: 'Chicken' }, { name: 'b', meal: 'Chicken' }] })).body.code, 'plus')
    const no = await g.visit('w-rsvp', { slug: site.slug, rev: r.body.mine.rev, people: h.people.map((p: any) => ({ id: p.id, reply: 'no' })), plus: [] }); assert.equal(no.status, 200); assert.equal(no.body.address, ''); now = await get(); assert.equal(countReplies(now.households).no, 2); assert.equal(now.households[0].people.length, 2)
    await b.call('POST', 'site-guests', { op: 'newlink', id: h.id }); assert.equal((await g.visit(`/w/emma-and-jack/i/${h.code}`)).headers.get('location'), '/w/emma-and-jack?link=old'); assert.equal((await g.visit('w-rsvp', send)).status, 401); assert.doesNotMatch((await g.visit('/w/emma-and-jack')).text, /John Smith/)
  } finally { s.end() }
})
test('QR code: exact full name, once; two at the same time; same names; not after the deadline', async () => {
  const s = await shop(); try {
    const { b, site, yes } = await live(s, 'bride@x.com', SITE, 'John and Jane Smith\nAna Garcia\nChris Hill\nChris Hill'), g = s.browser(), find = (name: string, w = s.browser()) => w.visit('w-find', { slug: site.slug, name })
    for (const n of ['John', 'Smith', 'J Smith', 'Jon Smith', '']) assert.equal((await find(n)).status, 404, n); assert.equal((await find('chris hill')).body.code, 'two')
    const a = await find(' JOHN  smith ', g), z = await find('Jane Smith'); assert.equal(a.status, 200); assert.equal((await g.visit('w-rsvp', yes(a.body.mine, { token: a.body.token }))).status, 200)
    assert.equal((await s.browser().visit('w-rsvp', yes(z.body.mine, { token: z.body.token, people: z.body.mine.people.map((p: any) => ({ id: p.id, reply: 'no' })) }))).body.code, 'replied'); assert.equal((await find('Jane Smith')).body.code, 'replied')
    assert.match((await g.visit('/w/emma-and-jack')).text, /John Smith/) // the phone that replied can still change it
    assert.equal((await g.visit('w-rsvp', { slug: site.slug, rev: 1, people: [], token: 'junk' })).status, 409); assert.equal((await s.browser().visit('w-rsvp', { slug: site.slug, rev: 1, people: [] })).status, 401)
    const r = await b.call('POST', 'site', { rev: (await b.call('GET', 'site')).body.site.rev, draft: { ...SITE, deadline: '2026-01-01' } }); assert.equal(r.status, 200); await b.call('POST', 'site-publish', { on: true }); assert.equal((await find('Ana Garcia')).body.code, 'closed')
    const ana = (await b.call('GET', 'site')).body.site.households[1]; assert.equal((await b.call('POST', 'site-guests', { op: 'reply', id: ana.id, people: [{ id: ana.people[0].id, reply: 'yes', meal: 'Chicken' }] })).body.site.households[1].people[0].reply, 'yes')
  } finally { s.end() }
})
test('the couple changes a household while a guest is replying', async () => {
  const s = await shop(); try {
    const { b, site, yes } = await live(s), g = s.browser(), h = site.households[2]; await g.visit(`/w/emma-and-jack/i/${h.code}`)
    await b.call('POST', 'site-guests', { op: 'edit', id: h.id, label: 'Lees', plusMax: 0, people: [{ id: h.people[0].id, name: 'Robert Lee' }, { name: 'Tim Lee' }] })
    const r = await g.visit('w-rsvp', yes(h)); assert.equal(r.body.code, 'changed'); assert.deepEqual(r.body.mine.people.map((p: any) => p.name), ['Robert Lee', 'Tim Lee']); assert.equal((await g.visit('w-rsvp', yes(r.body.mine))).status, 200)
  } finally { s.end() }
})
test('password, hidden address and renamed address', async () => {
  const s = await shop(); try {
    const { b, site, yes } = await live(s, 'bride@x.com', { ...SITE, hideAddress: true }), g = s.browser(), h = site.households[1]
    const t = (await g.visit('/w/emma-and-jack')).text; assert.doesNotMatch(t, /Hidden Lane/); assert.match(t, /after you RSVP yes/); assert.doesNotMatch((await g.visit('/w/emma-and-jack/date.ics')).text, /Hidden Lane/)
    await g.visit(`/w/emma-and-jack/i/${h.code}`); assert.match((await g.visit('w-rsvp', yes(h))).body.address, /Hidden Lane/); assert.match((await g.visit('/w/emma-and-jack')).text, /Hidden Lane/); assert.match((await g.visit('/w/emma-and-jack/date.ics')).text, /DTSTART:20991009T163000[\s\S]*Hidden Lane/)
    await b.call('POST', 'site-settings', { password: 'Barn Dance' }); const n = s.browser(); assert.doesNotMatch((await n.visit('/w/emma-and-jack')).text, /Emma|Smith Barn/); assert.equal((await n.visit('w-find', { slug: site.slug, name: 'Bob Lee' })).status, 404)
    assert.equal((await n.visit('w-enter', { slug: site.slug, password: 'nope' })).status, 400); assert.equal((await n.visit('w-enter', { slug: site.slug, password: ' barn dance ' })).status, 200); assert.match((await n.visit('/w/emma-and-jack')).text, /Smith Barn/)
    assert.match((await g.visit('/w/emma-and-jack')).text, /Smith Barn/); await b.call('POST', 'site-settings', { password: 'changed' }); assert.doesNotMatch((await n.visit('/w/emma-and-jack')).text, /Smith Barn/); await b.call('POST', 'site-settings', { password: '' })
    assert.equal((await b.call('POST', 'site-settings', { slug: 'Emma Jack 2099' })).body.site.slug, 'emma-jack-2099'); assert.equal((await n.visit('/w/emma-and-jack')).headers.get('location'), '/w/emma-jack-2099')
    const o = await live(s, 'two@x.com', { ...SITE, date: '2098-01-01' }); assert.equal(o.site.slug, 'emma-and-jack-2098'); assert.equal((await o.b.call('POST', 'site-settings', { slug: 'emma-and-jack' })).body.code, 'taken')
  } finally { s.end() }
})
test('another couple can never read or change a site; typed text is never code', async () => {
  const s = await shop(); try {
    const evil = '</script><script>alert(1)</script>', { site } = await live(s, 'one@x.com', { ...SITE, welcome: `${evil} https://ok.test/a"onclick=x`, faq: [{ q: evil, a: evil }], registry: [{ label: evil, url: 'javascript:alert(1)' }], notice: evil }, `${evil} Smith`), o = await live(s, 'two@x.com', { ...SITE, a: 'Mia' })
    for (const b of [{ op: 'remove' }, { op: 'reply', people: [] }, { op: 'edit', people: ['x y'] }, { op: 'newlink' }]) assert.equal((await o.b.call('POST', 'site-guests', { ...b, id: site.households[0].id })).status, 404)
    const g = s.browser(); await g.visit(`/w/emma-and-jack/i/${site.households[0].code}`); const t = (await g.visit('/w/emma-and-jack')).text; assert.doesNotMatch(t, /<script>alert|javascript:alert|"onclick/); assert.equal(t.match(/<script/g)!.length, 2)
    assert.equal((await g.visit(`/w/mia-and-jack/i/${site.households[0].code}`)).headers.get('location'), '/w/mia-and-jack?link=old'); assert.equal((await g.visit('/w/nobody-here')).status, 404)
  } finally { s.end() }
})
test('photo: jpeg only, location removed, shown once published', async () => {
  const s = await shop(); try {
    const { b } = await live(s), g = s.browser(), seg = (m: number, x: string) => Buffer.concat([Buffer.from([0xff, m, 0, x.length + 2]), Buffer.from(x)]), jpg = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, 'JFIF'), seg(0xe1, 'Exif GPS 37.77'), seg(0xdb, 'table'), Buffer.from([0xff, 0xda]), Buffer.from('.'.repeat(300))]).toString('base64')
    assert.equal((await b.call('POST', 'site-photo', { data: Buffer.from('<svg>'.padEnd(200)).toString('base64') })).status, 400)
    const id = (await b.call('POST', 'site-photo', { data: jpg })).body.site.draft.photo; assert.equal((await g.visit(`/w/emma-and-jack/photo/${id}`)).status, 404); await b.call('POST', 'site-publish', { on: true }); const p = await g.visit(`/w/emma-and-jack/photo/${id}`); assert.equal(p.headers.get('content-type'), 'image/jpeg'); assert.match(p.text, /JFIF[\s\S]*table/); assert.doesNotMatch(p.text, /GPS/)
  } finally { s.end() }
})
test('partner signs in with their own email and can be removed', async () => {
  const s = await shop(); try {
    const { b } = await live(s); assert.equal((await b.call('POST', 'site-partner', { email: 'jack@x.com' })).body.site.partner, 'jack@x.com'); assert.match(s.mails.at(-1).subject, /Emma & Jack shared/)
    const p = s.browser(); await p.call('POST', 'restore', { email: 'jack@x.com', next: '/plan/my-plan' }); const token = /token=(\S+)/.exec(s.mails.at(-1).text)![1]; await p.call('POST', 'exchange', { token })
    assert.equal((await p.call('GET', 'site')).body.site.slug, 'emma-and-jack'); assert.equal((await p.call('GET', 'plan')).status, 200); assert.equal((await p.call('GET', 'me')).body.tier, 'website')
    await b.call('POST', 'site-partner', { email: null }); assert.equal((await p.call('GET', 'site')).status, 401); assert.equal((await b.call('GET', 'site')).status, 200)
  } finally { s.end() }
})
test('evening note once a day, hosting notices, and guest data erased after hosting ends', async () => {
  const s = await shop(); try {
    const { b, site, yes } = await live(s), g = s.browser(), h = site.households[1]; await g.visit(`/w/emma-and-jack/i/${h.code}`); await g.visit('w-rsvp', yes(h)); const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }), at = (t: string, plus = 1) => new Date(Date.parse(`${day}T${t}:00-06:00`) + plus * 864e5)
    assert.equal(await queueSiteMail(s.db, at('12:00')), 0); assert.equal(await queueSiteMail(s.db, at('18:00')), 1); assert.equal(await queueSiteMail(s.db, at('18:15')), 0); assert.equal(await queueSiteMail(s.db, at('18:00', 2)), 0)
    const m = (await s.db.query(`select payload from plan_mail where template='replies'`)).rows[0].payload; assert.deepEqual([m.names, m.yes, m.waiting], [['Ana Garcia'], 1, 4])
    const end = Date.parse((await s.db.query(`select expires_at from plan_sites`)).rows[0].expires_at); assert.equal(await queueSiteMail(s.db, new Date(end - 29 * 864e5)), 1); assert.equal(await queueSiteMail(s.db, new Date(end - 28 * 864e5)), 0); assert.equal(await queueSiteMail(s.db, new Date(end - 5 * 864e5)), 1)
    await queueSiteMail(s.db, new Date(end + 29 * 864e5)); assert.equal((await s.db.query(`select 1 from plan_guests`)).rows.length, 5); await queueSiteMail(s.db, new Date(end + 31 * 864e5)); for (const t of ['plan_guests', 'plan_households', 'plan_replies']) assert.equal((await s.db.query(`select 1 from ${t}`)).rows.length, 0); assert.equal((await b.call('GET', 'plan')).status, 200)
  } finally { s.end() }
})
test('seating chart: keeps tables, matches names, adds only yes, flags people who declined', () => {
  const P = (id: string, name: string, reply: any) => ({ id, name, plus: false, reply, meal: '', diet: '' }), hs = [{ id: 'h', label: 'L', plusMax: 0, rev: 1, textedAt: null, repliedAt: 'x', code: '', people: [P('1', 'Ann Lee', 'yes'), P('2', 'Bo Lee', 'no'), P('3', 'Cy Lee', 'yes'), P('4', 'Di Lee', null)] }] as Household[]
  const make = (p: any) => ({ id: '', name: p.name, rsvpStatus: 'Yes' as const, tableId: null }), old = [{ id: 'g1', name: 'ann lee', rsvpStatus: 'Pending' as const, tableId: 't1' }, { id: 'g2', name: 'Bo Lee', rsvpStatus: 'Pending' as const, tableId: 't2' }, { id: 'g3', name: 'Zed', rsvpStatus: 'Yes' as const, tableId: null }]
  const r = mergeSeating(old, hs, make); assert.equal(r.added, 1); assert.deepEqual(r.stillSeated, ['Bo Lee']); assert.deepEqual(r.guests.map((g) => [g.name, g.tableId, g.rsvpStatus]), [['ann lee', 't1', 'Yes'], ['Bo Lee', 't2', 'No'], ['Zed', null, 'Yes'], ['Cy Lee', null, 'Yes']])
  assert.equal(mergeSeating(r.guests, hs, make).added, 0)
})
test('page visits start the email job, at most once every 10 minutes', async () => {
  const s = await shop(); try {
    s.deps.config = { ...s.deps.config, jobsOnVisit: true }; const jobs = async () => { await s.settled(); return (await s.db.query(`select status from plan_mail where dedupe like 'visit%' order by id`)).rows.map((r) => r.status) }
    const put = (k: string) => s.db.query(`insert into plan_mail(dedupe,template,to_email,payload) values($1,'hosting','a@x.com','{"until":"2028-01-01"}')`, [k])
    await put('visit1'); await s.browser().call('GET', 'me'); assert.deepEqual(await jobs(), ['sent']); await put('visit2'); await s.browser().call('GET', 'me'); assert.deepEqual(await jobs(), ['sent', 'queued'])
    await s.db.query(`update plan_rate_limits set resets_at=now()-interval '1 second'`); await s.browser().call('GET', 'me'); assert.deepEqual(await jobs(), ['sent', 'sent'])
  } finally { s.end() }
})
