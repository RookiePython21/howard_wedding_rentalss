// The couple's wedding website on the server: their private tools, and what guests may see and do.
// Guests get an allowlist (SiteContent plus their own household). Budget, vendors and other households never leave here.
import { createHmac, randomBytes } from 'node:crypto'
import type { Config } from './config.js'
import type { Db, Q, Row } from './db.js'
import { body, fail, ip, json, limited, viewer, type Ctx } from './http.js'
import { drainMail, enqueue } from './mail.js'
import { entitlements, upsertCustomer, type Viewer } from './orders.js'
import { cleanEmail, newId, safeEqual, sign, unsign } from './security.js'
import { calendarFile, notFoundPage, passwordPage, sitePage } from './sitepage.js'
import { blankSite, cleanSlug, countReplies, hostedUntil, isClosed, line, nameKey, parseSite, SITE_MAX, slugFor, type Household, type Person, type Reply, type SiteContent } from '../../src/plan/site.js'

const mac = (c: Config, s: string) => createHmac('sha256', c.signingSecret).update(s).digest('hex')
const shortId = () => randomBytes(5).toString('hex')
/** The private link for one household. It is worked out, not stored, and changing link_ver cancels it. */
export const inviteCode = (c: Config, h: { id: string; link_ver: number }) => `${h.id}${mac(c, `invite:${h.id}:${h.link_ver}`).slice(0, 16)}`

async function householdsOf(q: Q, c: Config, site: string, only?: string): Promise<Household[]> {
  const hs = (await q.query(`select * from plan_households where site_id=$1 and ($2::text is null or id=$2) order by sort`, [site, only ?? null])).rows
  const gs = (await q.query(`select * from plan_guests where site_id=$1 and ($2::text is null or household_id=$2) order by plus, sort, id`, [site, only ?? null])).rows
  const by = new Map<string, Person[]>(); for (const g of gs) by.set(g.household_id, [...(by.get(g.household_id) ?? []), { id: g.id, name: g.name, plus: g.plus, reply: g.reply, meal: g.meal, diet: g.diet }])
  return hs.map((h) => ({ id: h.id, label: h.label, plusMax: h.plus_max, rev: h.rev, textedAt: h.texted_at && new Date(h.texted_at).toISOString(), repliedAt: h.replied_at && new Date(h.replied_at).toISOString(), code: inviteCode(c, h as never), people: by.get(h.id) ?? [] }))
}

// ---- The couple --------------------------------------------------------------------------------
const PAID = `exists(select 1 from plan_entitlements e where e.order_id=s.order_id and e.status='active' and e.tier='website')`
const mySite = async (q: Q, v: Viewer, lock = false) => (await q.query(`select s.* from plan_sites s join plan_orders o on o.id=s.order_id where (o.session_hash=$1 or ($2::text is not null and o.customer_id=$2)) and ${PAID} order by s.created_at desc limit 1${lock ? ' for update of s' : ''}`, [v.hash, v.customerId])).rows[0]
const websiteOrder = async (q: Q, v: Viewer) => (await entitlements(q, v)).filter((e) => e.tier === 'website').at(-1)
async function owner(x: Ctx) { const { v } = await viewer(x, false); return v && (await websiteOrder(x.db, v)) ? v : null }
const locked = () => fail(401, 'sign_in', 'We could not find a wedding website in this browser. Sign in by email to open it.')
const none = () => fail(404, 'no_site', 'Set up your website first.')

async function view(x: Ctx, v: Viewer, s: Row) {
  const o = (await x.db.query(`select o.customer_id, c.email from plan_orders o left join plan_customers c on c.id=o.customer_id where o.id=$1`, [s.order_id])).rows[0]
  const partner = (await x.db.query(`select c.email from plan_members m join plan_customers c on c.id=m.customer_id where m.owner_id=$1`, [o.customer_id])).rows[0]
  return { id: s.id, slug: s.slug, url: `${x.config.origin || x.url.origin}/w/${s.slug}`, rev: s.rev, draft: parseSite(s.draft), live: s.live ? parseSite(s.live) : null, published: s.published, locked: !!s.pass_hash, tell: s.tell, expires: new Date(s.expires_at).toISOString().slice(0, 10),
    email: o.email, partner: partner?.email ?? null, households: await householdsOf(x.db, x.config, s.id) }
}
async function getSite(x: Ctx) {
  const v = await owner(x); if (!v) return locked()
  const s = await mySite(x.db, v)
  return json({ site: s ? await view(x, v, s) : null })
}
/** First visit after paying. Names, date and design may already have been typed on the sales page. */
async function startSite(x: Ctx) {
  const v = await owner(x); if (!v) return locked()
  const c = parseSite((await body(x.req, 40_000)).draft); c.photo = ''
  if (!c.a.trim() || !c.b.trim()) return fail(400, 'names', 'Enter both names.')
  await x.db.tx(async (q) => {
    const ent = (await websiteOrder(q, v))!
    await q.query(`select pg_advisory_xact_lock(hashtext($1))`, [`site:${ent.order_id}`])
    if (await mySite(q, v)) return // two tabs: keep the first
    const paid = (await q.query(`select coalesce(paid_at, created_at) at from plan_orders where id=$1`, [ent.order_id])).rows[0].at
    const base = cleanSlug(slugFor(c.a, c.b)) ?? 'our-wedding', year = c.date.slice(0, 4), id = newId('site')
    for (const slug of [base, ...(year ? [`${base}-${year}`] : []), ...Array.from({ length: 5 }, () => `${base}-${shortId().slice(0, 5)}`)]) {
      if (!(await q.query(`insert into plan_site_slugs(slug,site_id) values($1,$2) on conflict do nothing returning slug`, [slug, id])).rows.length) continue
      await q.query(`insert into plan_sites(id,order_id,slug,draft,expires_at) values($1,$2,$3,$4,$5)`, [id, ent.order_id, slug, JSON.stringify(c), hostedUntil(new Date(paid))]); return
    }
    throw new Error('no free address')
  })
  return json({ site: await view(x, v, (await mySite(x.db, v))!) })
}
/** Runs one change on the couple's site, one at a time, and sends back the whole site. */
async function change(x: Ctx, max: number, fn: (q: Q, s: Row, b: Record<string, any>, v: Viewer) => Promise<Response | void>) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const v = await owner(x); if (!v) return locked()
  if (await limited(x.db, 'site-edit', v.hash, 3000, 3600)) return fail(429, 'slow_down', 'Too many changes at once. Please wait a few minutes.')
  const b = await body(x.req, max)
  const bad = await x.db.tx(async (q) => { const s = await mySite(q, v, true); return s ? await fn(q, s, b, v) : none() })
  return bad ?? json({ site: await view(x, v, (await mySite(x.db, v))!) })
}
const saveSite = (x: Ctx) => change(x, 60_000, async (q, s, b) => {
  if (b.rev !== s.rev) return fail(409, 'changed', 'Your website was changed on another device, so we opened that copy. Please redo your last change.')
  const c = parseSite(b.draft)
  if (c.photo && !(await q.query(`select 1 from plan_site_photos where id=$1 and site_id=$2`, [c.photo, s.id])).rows.length) c.photo = ''
  await q.query(`update plan_sites set draft=$2, rev=rev+1, updated_at=now() where id=$1`, [s.id, JSON.stringify(c)])
})
const publish = (x: Ctx) => change(x, 500, async (q, s, b) => {
  if (b.on !== true) { await q.query(`update plan_sites set published=false where id=$1`, [s.id]); return }
  const c = parseSite(s.draft)
  if (!c.a.trim() || !c.b.trim()) return fail(400, 'names', 'Add both names before you publish.')
  if (new Date(s.expires_at) < new Date()) return fail(400, 'ended', 'Hosting for this website has ended.')
  await q.query(`update plan_sites set published=true, live=draft, live_at=now() where id=$1`, [s.id])
  await q.query(`delete from plan_site_photos where site_id=$1 and id<>$2 and created_at < now()-interval '1 hour'`, [s.id, c.photo])
})
const settings = (x: Ctx) => change(x, 2000, async (q, s, b) => {
  if (typeof b.tell === 'boolean') await q.query(`update plan_sites set tell=$2 where id=$1`, [s.id, b.tell])
  if (typeof b.password === 'string') {
    const p = b.password.trim(); if (p && (p.length < 4 || p.length > 60)) return fail(400, 'password', 'Use 4 to 60 characters.')
    await q.query(`update plan_sites set pass_hash=$2 where id=$1`, [s.id, p ? mac(x.config, `pass:${s.id}:${p.toLowerCase()}`) : null])
  }
  if (b.slug !== undefined) {
    const slug = cleanSlug(b.slug); if (!slug) return fail(400, 'slug', 'Use 3 to 50 letters, numbers and dashes.')
    // An address is never handed to another couple, and old ones keep working, so printed cards stay good.
    await q.query(`insert into plan_site_slugs(slug,site_id) values($1,$2) on conflict do nothing`, [slug, s.id])
    if ((await q.query(`select site_id from plan_site_slugs where slug=$1`, [slug])).rows[0].site_id !== s.id) return fail(409, 'taken', 'Another couple has that address. Try adding the year.')
    await q.query(`update plan_sites set slug=$2 where id=$1`, [s.id, slug])
  }
})

const addPerson = (q: Q, site: string, house: string, name: string, sort: number, o: { plus?: boolean; reply?: Reply; meal?: string; diet?: string } = {}) =>
  q.query(`insert into plan_guests(id,site_id,household_id,name,name_key,plus,reply,meal,diet,sort) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [shortId() + shortId().slice(0, 4), site, house, name, nameKey(name), !!o.plus, o.reply ?? null, o.meal ?? '', o.diet ?? '', sort])
const plusOf = (v: unknown) => (Number.isInteger(v) ? Math.max(0, Math.min(SITE_MAX.plus, v as number)) : 0)
const log = (q: Q, site: string, house: string, who: 'guest' | 'couple', said: object) => q.query(`insert into plan_replies(site_id,household_id,who,said) values($1,$2,$3,$4)`, [site, house, who, JSON.stringify(said)])
const said = (p: { name: string; reply: Reply; meal?: string; diet?: string }) => ({ name: p.name, reply: p.reply, meal: p.meal ?? '', diet: p.diet ?? '' })

const guests = (x: Ctx) => change(x, 400_000, async (q, s, b) => {
  const id = typeof b.id === 'string' ? b.id : '', house = id ? (await q.query(`select * from plan_households where id=$1 and site_id=$2 for update`, [id, s.id])).rows[0] : null
  const names = (v: unknown) => (Array.isArray(v) ? v.slice(0, SITE_MAX.perHousehold).map((p) => ({ id: typeof p?.id === 'string' ? p.id as string : '', name: line(typeof p === 'string' ? p : p?.name, 80).trim() })).filter((p) => p.name) : [])
  const room = async (more: number) => Number((await q.query(`select count(*) n from plan_guests where site_id=$1`, [s.id])).rows[0].n) + more <= SITE_MAX.people
  if (b.op === 'add') {
    const fresh = (Array.isArray(b.households) ? b.households.slice(0, SITE_MAX.households) : []).map((h: Row) => ({ label: line(h?.label, 80).trim(), plus: plusOf(h?.plusMax), people: names(h?.people) })).filter((h) => h.people.length)
    if (!fresh.length) return fail(400, 'guests', 'Add at least one name.')
    if (!(await room(fresh.reduce((n, h) => n + h.people.length, 0)))) return fail(400, 'full', `A guest list holds up to ${SITE_MAX.people.toLocaleString('en-US')} people.`)
    for (const h of fresh) { const hid = shortId(); await q.query(`insert into plan_households(id,site_id,label,plus_max) values($1,$2,$3,$4)`, [hid, s.id, h.label || h.people[0].name, h.plus]); for (const [i, p] of h.people.entries()) await addPerson(q, s.id, hid, p.name, i) }
    return
  }
  if (!house) return fail(404, 'household', 'That household is no longer on your list.')
  const touch = () => q.query(`update plan_households set rev=rev+1 where id=$1`, [house.id])
  if (b.op === 'edit') {
    const people = names(b.people), old = (await q.query(`select * from plan_guests where household_id=$1`, [house.id])).rows
    if (!people.length) return fail(400, 'guests', 'Keep at least one name, or remove the household.')
    if (!(await room(people.length))) return fail(400, 'full', 'Your guest list is full.')
    await q.query(`delete from plan_guests where household_id=$1 and not (id = any($2::text[]))`, [house.id, people.map((p) => p.id)])
    for (const [i, p] of people.entries()) if (old.some((o) => o.id === p.id)) await q.query(`update plan_guests set name=$2, name_key=$3, sort=$4 where id=$1`, [p.id, p.name, nameKey(p.name), i]); else await addPerson(q, s.id, house.id, p.name, i)
    await q.query(`update plan_households set label=$2, plus_max=$3 where id=$1`, [house.id, line(b.label, 80).trim() || people[0].name, plusOf(b.plusMax)]); await touch(); return
  }
  if (b.op === 'reply') { // someone called, or told them in person. The couple may do this after the deadline too.
    const old = (await q.query(`select * from plan_guests where household_id=$1`, [house.id])).rows, out = []
    for (const p of (Array.isArray(b.people) ? b.people.slice(0, 40) : []) as Row[]) {
      const g = old.find((o) => o.id === p?.id); if (!g) continue
      const n = { name: g.name, reply: (p.reply === 'yes' || p.reply === 'no' ? p.reply : null) as Reply, meal: p.reply === 'yes' ? line(p.meal ?? g.meal, 60).trim() : '', diet: p.reply === 'yes' ? line(p.diet ?? g.diet, 200).trim() : '' }
      await q.query(`update plan_guests set reply=$2, meal=$3, diet=$4 where id=$1`, [g.id, n.reply, n.meal, n.diet]); out.push(said(n))
    }
    await q.query(`update plan_households set replied_at=case when exists(select 1 from plan_guests where household_id=$1 and reply is not null) then coalesce(replied_at,now()) end where id=$1`, [house.id])
    await log(q, s.id, house.id, 'couple', out); await touch(); return
  }
  if (b.op === 'texted') { await q.query(`update plan_households set texted_at=now() where id=$1`, [house.id]); return }
  if (b.op === 'newlink') { await q.query(`update plan_households set link_ver=link_ver+1, texted_at=null where id=$1`, [house.id]); return }
  if (b.op === 'remove') { await q.query(`delete from plan_replies where household_id=$1`, [house.id]); await q.query(`delete from plan_households where id=$1`, [house.id]); return }
  return fail(400, 'bad_request', 'We could not read that request.')
})

/** Drops everything a phone writes beside the picture itself, such as where it was taken. Keeps the color profile. */
export function stripJpeg(b: Buffer): Buffer | null {
  if (!(b[0] === 0xff && b[1] === 0xd8)) return null
  const keep = [b.subarray(0, 2)]
  for (let i = 2; i + 4 <= b.length;) {
    if (b[i] !== 0xff) return null
    const m = b[i + 1]; if (m === 0xda) { keep.push(b.subarray(i)); return Buffer.concat(keep) }
    const n = b.readUInt16BE(i + 2); if (n < 2) return null
    if (!((m >= 0xe1 && m <= 0xef && m !== 0xe2 && m !== 0xee) || m === 0xfe)) keep.push(b.subarray(i, i + 2 + n))
    i += 2 + n
  }
  return null
}
const photo = (x: Ctx) => change(x, 1_400_000, async (q, s, b) => {
  const buf = typeof b.data === 'string' ? stripJpeg(Buffer.from(b.data, 'base64')) : null
  if (!buf || buf.length < 100 || buf.length > 1_000_000) return fail(400, 'photo', 'We could not use that photo. Try another JPEG or PNG.')
  if (Number((await q.query(`select count(*) n from plan_site_photos where site_id=$1`, [s.id])).rows[0].n) >= 30) await q.query(`delete from plan_site_photos where site_id=$1 and id not in ($2,$3)`, [s.id, parseSite(s.draft).photo, parseSite(s.live).photo])
  const id = shortId() + shortId()
  await q.query(`insert into plan_site_photos(id,site_id,mime,body) values($1,$2,'image/jpeg',$3)`, [id, s.id, new Uint8Array(buf)])
  await q.query(`update plan_sites set draft=jsonb_set(draft,'{photo}',to_jsonb($2::text)), rev=rev+1, updated_at=now() where id=$1`, [s.id, id])
})
async function partner(x: Ctx) {
  let mail = ''
  const r = await change(x, 1000, async (q, s, b) => {
    const o = (await q.query(`select o.customer_id, c.email from plan_orders o join plan_customers c on c.id=o.customer_id where o.id=$1`, [s.order_id])).rows[0]
    if (b.email === null) { const gone = (await q.query(`delete from plan_members where owner_id=$1 returning customer_id`, [o.customer_id])).rows; for (const g of gone) await q.query(`update plan_sessions set customer_id=null where customer_id=$1`, [g.customer_id]); return }
    const email = cleanEmail(b.email); if (!email) return fail(400, 'email', 'Enter a valid email address.')
    if (email === o.email) return fail(400, 'same', 'That is the email you bought with, so it already works.')
    if (await limited(q, 'partner', s.id, 5, 86400)) return fail(429, 'slow_down', 'Too many tries. Please try again tomorrow.')
    const cid = await upsertCustomer(q, email)
    if ((await q.query(`select 1 from plan_entitlements where customer_id=$1 and status='active'`, [cid])).rows.length || (await q.query(`select 1 from plan_members where customer_id=$1 and owner_id<>$2`, [cid, o.customer_id])).rows.length) return fail(409, 'has_plan', 'That email already has a plan of its own. Use a different one.')
    await q.query(`delete from plan_members where owner_id=$1 and customer_id<>$2`, [o.customer_id, cid]); await q.query(`insert into plan_members(customer_id,owner_id) values($1,$2) on conflict do nothing`, [cid, o.customer_id])
    const c = parseSite(s.draft); mail = `partner:${s.id}:${Date.now()}`
    await enqueue(q, { dedupe: mail, template: 'partner', to: email, customerId: cid, payload: { email, from: c.a && c.b ? `${c.a} & ${c.b}` : 'Your partner' } })
  })
  if (mail) await drainMail(x.db, x.config, 1, mail).catch(() => undefined)
  return r
}
/** The draft, exactly as a guest would see it. Replies in it go nowhere. */
async function preview(x: Ctx) {
  const v = await owner(x), s = v && await mySite(x.db, v); if (!s) return page(notFoundPage(), 404)
  const c = parseSite(s.draft)
  return page(sitePage(c, { base: `/w/${s.slug}`, photo: c.photo ? `/api/plan/site-photo?id=${c.photo}` : '', origin: x.config.origin, preview: true, open: true, closed: false, hidden: c.hideAddress, mine: null, support: x.config.supportEmail }), 200, true)
}
/** The sales page shows a couple their own names on each design. Nothing is saved. */
async function demo(x: Ctx) {
  const dest = x.req.headers.get('sec-fetch-dest'); if (dest && dest !== 'iframe') return page(notFoundPage(), 404)
  const p = x.url.searchParams, c = parseSite({ ...SAMPLE, a: p.get('a')?.slice(0, 30) || 'Emma', b: p.get('b')?.slice(0, 30) || 'Jack', date: p.get('date') || SAMPLE.date, theme: p.get('theme') })
  return page(sitePage(c, { base: '/w/sample', photo: '', origin: x.config.origin, preview: true, open: true, closed: false, hidden: false, mine: null, support: x.config.supportEmail }), 200, true)
}
const SAMPLE = blankSite({ date: '2027-10-09', time: '16:30', place: 'Sample Barn', address: '100 Sample Road, Springfield, KY', welcome: 'We are so glad you can be part of our day. Everything you need is on this page.', schedule: [{ time: '16:30', label: 'Ceremony' }, { time: '17:30', label: 'Drinks and photos' }, { time: '18:30', label: 'Dinner and dancing' }], dress: 'Dressy, and bring shoes that are happy on grass.', parking: 'Park in the field beside the barn. It is a short walk.', meals: ['Chicken', 'Vegetarian'], faq: [{ q: 'Can we bring our kids?', a: 'Yes. Please count them in your RSVP.' }] })
async function myPhoto(x: Ctx) {
  const v = await owner(x), s = v && await mySite(x.db, v), p = s && (await x.db.query(`select * from plan_site_photos where id=$1 and site_id=$2`, [x.url.searchParams.get('id') ?? '', s.id])).rows[0]
  return p ? image(p, 'private, max-age=3600') : fail(404, 'not_found', 'Not found')
}
const image = (p: Row, cache: string) => new Response(new Uint8Array(p.body), { headers: { 'Content-Type': p.mime, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' } })

// ---- Guests ------------------------------------------------------------------------------------
interface Pass { k: 'guest'; s: string; h?: string; v?: number; p?: string; exp: number }
const cookieName = (site: string) => `hwr_w_${site.replace(/\W/g, '').slice(-10)}`
const setPass = (x: Ctx, s: Row, p: Partial<Pass>) => `${cookieName(s.id)}=${sign({ k: 'guest', s: s.id, ...(s.pass_hash ? { p: s.pass_hash.slice(0, 16) } : {}), ...p, exp: Date.now() + 400 * 864e5 }, x.config.signingSecret)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000${(x.config.origin || x.url.origin).startsWith('https:') ? '; Secure' : ''}`
function readPass(x: Ctx, s: Row): Pass | null {
  const m = (x.req.headers.get('cookie') ?? '').match(new RegExp(`(?:^|;\\s*)${cookieName(s.id)}=([\\w.-]{20,600})(?:;|$)`)), p = m && unsign<Pass>(m[1], x.config.signingSecret)
  return p && p.k === 'guest' && p.s === s.id ? p : null
}
const bySlug = async (q: Q, slug: string) => (await q.query(`select s.* from plan_site_slugs a join plan_sites s on s.id=a.site_id where a.slug=$1 and s.published and s.live is not null and s.expires_at > now() and ${PAID}`, [slug.toLowerCase()])).rows[0]
/** The household behind this browser's cookie, if its link still works. */
const passHouse = async (q: Q, p: Pass | null) => (p?.h ? (await q.query(`select * from plan_households where id=$1 and site_id=$2 and link_ver=$3`, [p.h, p.s, p.v])).rows[0] : undefined)
const mayEnter = (s: Row, p: Pass | null, house: Row | undefined) => !s.pass_hash || !!house || p?.p === s.pass_hash.slice(0, 16)
const forGuest = (h: Household) => ({ rev: h.rev, plusMax: h.plusMax, replied: !!h.repliedAt, people: h.people.map(({ id, name, plus, reply, meal, diet }) => ({ id, name, plus, reply, meal, diet })) })

const HEAD = (own = false) => ({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': own ? 'SAMEORIGIN' : 'DENY' })
const page = (p: { html: string; nonce: string }, status = 200, own = false, extra: Record<string, string> = {}) => new Response(p.html, { status, headers: { ...HEAD(own), 'Content-Security-Policy': `default-src 'none'; img-src 'self'; font-src 'self'; style-src 'nonce-${p.nonce}'; script-src 'nonce-${p.nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors ${own ? "'self'" : "'none'"}`, ...extra } })

/** /w/slug, /w/slug/i/code, /w/slug/photo/id and /w/slug/date.ics */
export async function guestPage(x: Ctx, path: string): Promise<Response> {
  try {
    const [slug = '', what = '', arg = ''] = path.split('/'), s = /^[\w-]{1,60}$/.test(slug) ? await bySlug(x.db, slug) : undefined
    if (!s) return page(notFoundPage(), 404)
    const base = `/w/${s.slug}`, go = (to: string, cookie?: string) => new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', ...(cookie ? { 'Set-Cookie': cookie } : {}) } })
    if (what === 'i') {
      if (await limited(x.db, 'w-link', ip(x.req), 200, 600)) return page(notFoundPage('Please wait a few minutes and try your link again.'), 429)
      const h = /^[0-9a-f]{26}$/.test(arg) ? (await x.db.query(`select * from plan_households where id=$1 and site_id=$2`, [arg.slice(0, 10), s.id])).rows[0] : undefined
      // The code leaves the address bar at once, so a guest who shares the page does not share their reply.
      return h && safeEqual(arg, inviteCode(x.config, h as never)) ? go(`${base}#rsvp`, setPass(x, s, { h: h.id, v: h.link_ver })) : go(`${base}?link=old`)
    }
    const c = parseSite(s.live), pass = readPass(x, s), house = await passHouse(x.db, pass), inside = mayEnter(s, pass, house)
    if (what === 'photo') { const p = inside && arg === c.photo ? (await x.db.query(`select * from plan_site_photos where id=$1 and site_id=$2`, [arg, s.id])).rows[0] : undefined; return p ? image(p, s.pass_hash ? 'private, max-age=3600' : 'public, max-age=86400') : page(notFoundPage(), 404) }
    if (!inside) return page(passwordPage(c, { slug: s.slug }), 200)
    if (slug.toLowerCase() !== s.slug) return go(base)
    const mine = house ? (await householdsOf(x.db, x.config, s.id, house.id))[0] : null, hidden = c.hideAddress && !mine?.people.some((p) => p.reply === 'yes')
    if (what === 'date.ics') return c.date ? new Response(calendarFile(hidden ? { ...c, address: '' } : c, s.id), { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="wedding.ics"', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' } }) : page(notFoundPage(), 404)
    if (what) return go(base)
    const open = (await x.db.query(`select 1 from plan_guests where site_id=$1 limit 1`, [s.id])).rows.length > 0
    return page(sitePage(c, { base, photo: c.photo ? `${base}/photo/${c.photo}` : '', origin: x.config.origin || x.url.origin, preview: false, open, closed: isClosed(c), hidden, mine: mine && forGuest(mine), oldLink: x.url.searchParams.get('link') === 'old', slug: s.slug, support: x.config.supportEmail }))
  } catch (e) { console.error('wedding site error', (e as Error).message?.slice(0, 200)); return page(notFoundPage('This page did not load. Please try again in a minute.'), 500) }
}
async function guestSite(x: Ctx, b: Record<string, unknown>) {
  const s = typeof b.slug === 'string' ? await bySlug(x.db, b.slug) : undefined; if (!s) return null
  const pass = readPass(x, s), house = await passHouse(x.db, pass)
  return { s, c: parseSite(s.live), pass, house, inside: mayEnter(s, pass, house) }
}
const gone = () => fail(404, 'gone', 'This wedding website is not open right now.')
async function enter(x: Ctx) {
  const b = await body(x.req, 1000), g = await guestSite(x, b); if (!g) return gone()
  if (await limited(x.db, 'w-pass', `${g.s.id}:${ip(x.req)}`, 30, 900) || await limited(x.db, 'w-pass-all', g.s.id, 600, 3600)) return fail(429, 'slow_down', 'Too many tries. Please wait 15 minutes.')
  if (!g.s.pass_hash || (typeof b.password === 'string' && b.password.length < 100 && safeEqual(mac(x.config, `pass:${g.s.id}:${b.password.trim().toLowerCase()}`), g.s.pass_hash))) return json({ ok: true }, 200, { 'Set-Cookie': setPass(x, g.s, {}) })
  return fail(400, 'password', 'That password did not work. Check your invitation.')
}
/** From the QR code on a paper invitation: the exact full name opens that household, once, until someone has replied. */
async function findMe(x: Ctx) {
  const b = await body(x.req, 1000), g = await guestSite(x, b); if (!g?.inside) return gone()
  if (await limited(x.db, 'w-find', `${g.s.id}:${ip(x.req)}`, 60, 900) || await limited(x.db, 'w-find-all', g.s.id, 1500, 3600)) return fail(429, 'slow_down', 'Too many tries. Please wait 15 minutes.')
  if (isClosed(g.c)) return fail(410, 'closed', 'RSVPs are closed. Please contact the couple.')
  const key = nameKey(line(b.name, 100)), rows = key.includes(' ') ? (await x.db.query(`select distinct h.* from plan_guests p join plan_households h on h.id=p.household_id where p.site_id=$1 and p.name_key=$2 and not p.plus`, [g.s.id, key])).rows : []
  if (!rows.length) return fail(404, 'name', 'We could not find that name. Type your first and last name the way they are on your invitation, or ask the couple for your link.')
  if (rows.length > 1) return fail(409, 'two', 'Two guests have that name. Please ask the couple to text you your own link.')
  if (rows[0].replied_at) return fail(409, 'replied', 'We already have a reply for your household. To change it, use the link the couple texted you, or ask them to change it for you.')
  const h = (await householdsOf(x.db, x.config, g.s.id, rows[0].id))[0]
  return json({ token: sign({ k: 'rsvp', h: h.id, exp: Date.now() + 2 * 3600e3 }, x.config.signingSecret), mine: forGuest(h) })
}
async function rsvp(x: Ctx) {
  const b = await body(x.req, 20_000), g = await guestSite(x, b); if (!g?.inside) return gone()
  if (await limited(x.db, 'w-rsvp', `${g.s.id}:${ip(x.req)}`, 120, 900)) return fail(429, 'slow_down', 'Too many tries. Please wait 15 minutes.')
  const t = typeof b.token === 'string' ? unsign<{ k: string; h: string; exp: number }>(b.token, x.config.signingSecret) : null, byName = t?.k === 'rsvp' ? t.h : null, hid = byName ?? g.house?.id
  if (!hid) return fail(401, 'who', 'Please find your name again.')
  let cookie = ''
  const bad = await x.db.tx<Response | null>(async (q) => {
    const h = (await q.query(`select * from plan_households where id=$1 and site_id=$2 for update`, [hid, g.s.id])).rows[0]; if (!h) return fail(404, 'who', 'Please contact the couple about your invitation.')
    const old = (await householdsOf(q, x.config, g.s.id, h.id))[0], named = old.people.filter((p) => !p.plus), sent = Array.isArray(b.people) ? b.people as Row[] : [], plus = Array.isArray(b.plus) ? b.plus as Row[] : []
    const clean = (p: Row, name: string) => { const reply = (p?.reply === 'yes' || p?.reply === 'no' ? p.reply : null) as Reply, meal = line(p?.meal, 60).trim(); return { name, reply, meal: reply === 'yes' && g.c.meals.includes(meal) ? meal : '', diet: reply === 'yes' && g.c.askDiet ? line(p?.diet, 200).trim() : '' } }
    const people = named.map((p) => ({ id: p.id, ...clean(sent.find((n) => n?.id === p.id) ?? {}, p.name) }))
    const extra = plus.slice(0, 20).map((p, i) => clean({ ...p, reply: 'yes' }, line(p?.name, 80).trim() || `${named[0]?.name ?? h.label}’s guest${i ? ` ${i + 1}` : ''}`))
    // Sent twice because the first answer got lost on the way: say yes again.
    const same = JSON.stringify([...people.map(said), ...extra.map(said)]) === JSON.stringify([...named, ...old.people.filter((p) => p.plus)].map(said))
    if (!(same && old.repliedAt)) {
      if (isClosed(g.c)) return fail(410, 'closed', 'RSVPs are closed. Please contact the couple.')
      if (byName && old.repliedAt && g.house?.id !== h.id) return fail(409, 'replied', 'Someone in your household has already replied. To change it, ask the couple.')
      if (b.rev !== old.rev) return fail(409, 'changed', 'This reply was just changed. Here is the latest. Please check it and send again.', { mine: forGuest(old) })
      if (!people.some((p) => p.reply)) return fail(400, 'answer', 'Choose yes or no for at least one person.')
      if (extra.length > old.plusMax) return fail(400, 'plus', old.plusMax ? `You may bring ${old.plusMax}.` : 'This invitation does not include an extra guest.')
      if (extra.length && !people.some((p) => p.reply === 'yes')) return fail(400, 'plus', 'An extra guest can only come with someone who is invited.')
      const hungry = g.c.meals.length ? [...people, ...extra].find((p) => p.reply === 'yes' && !p.meal) : null; if (hungry) return fail(400, 'meal', `Pick a meal for ${hungry.name}.`)
      for (const p of people) await q.query(`update plan_guests set reply=$2, meal=$3, diet=$4 where id=$1`, [p.id, p.reply, p.meal, p.diet])
      await q.query(`delete from plan_guests where household_id=$1 and plus`, [h.id]); for (const [i, p] of extra.entries()) await addPerson(q, g.s.id, h.id, p.name, 100 + i, { ...p, plus: true })
      await q.query(`update plan_households set rev=rev+1, replied_at=now() where id=$1`, [h.id]); await log(q, g.s.id, h.id, 'guest', [...people, ...extra].map(said))
    }
    cookie = setPass(x, g.s, { h: h.id, v: h.link_ver }); return null
  })
  if (bad) return bad
  const mine = (await householdsOf(x.db, x.config, g.s.id, hid))[0], yes = mine.people.some((p) => p.reply === 'yes')
  return json({ mine: forGuest(mine), address: yes ? g.c.address : '' }, 200, { 'Set-Cookie': cookie })
}

export const SITE_GET = { site: getSite, 'site-demo': demo, 'site-preview': preview, 'site-photo': myPhoto }
export const SITE_POST = { 'site-start': startSite, site: saveSite, 'site-publish': publish, 'site-settings': settings, 'site-guests': guests, 'site-photo': photo, 'site-partner': partner, 'w-enter': enter, 'w-find': findMe, 'w-rsvp': rsvp }

// ---- Scheduled ---------------------------------------------------------------------------------
/** An evening note when guests replied, notice before hosting ends, and erasing guest data 30 days after it has. */
export async function queueSiteMail(db: Db, now = new Date()): Promise<number> {
  let n = 0; const hour = Number(now.toLocaleString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' })), day = now.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
  const live = (await db.query(`select s.*, o.customer_id, c.email from plan_sites s join plan_orders o on o.id=s.order_id join plan_customers c on c.id=o.customer_id where ${PAID} and s.expires_at > $1`, [now])).rows
  for (const s of live) {
    if (s.tell && hour >= 17 && hour < 21) {
      const fresh = (await db.query(`select r.household_id, h.label from plan_replies r join plan_households h on h.id=r.household_id where r.site_id=$1 and r.who='guest' and r.at > coalesce($2::timestamptz,'epoch') and r.at <= $3 group by 1,2 order by max(r.at)`, [s.id, s.told_at, now])).rows
      if (fresh.length) {
        const people = (await db.query(`select household_id, reply from plan_guests where site_id=$1`, [s.id])).rows, of = (h: string, r: string | null) => people.filter((p) => (!h || p.household_id === h) && p.reply === r).length
        const names = fresh.slice(0, 15).map((f) => `${f.label}: ${[of(f.household_id, 'yes') && `${of(f.household_id, 'yes')} yes`, of(f.household_id, 'no') && `${of(f.household_id, 'no')} no`].filter(Boolean).join(', ')}`), rest = fresh.length - names.length
        if (await enqueue(db, { dedupe: `replies:${s.id}:${day}`, template: 'replies', to: s.email, customerId: s.customer_id, payload: { households: fresh.length, names: [...(fresh.length === 1 ? [fresh[0].label] : names), ...(rest ? [`and ${rest} more`] : [])], yes: of('', 'yes'), no: of('', 'no'), waiting: of('', null) } })) { n++; await db.query(`update plan_sites set told_at=$2 where id=$1`, [s.id, now]) }
      }
    }
    const left = (new Date(s.expires_at).getTime() - now.getTime()) / 864e5, step = left <= 7 ? 7 : left <= 30 ? 30 : 0
    if (step && await enqueue(db, { dedupe: `hosting:${s.id}:${step}`, template: 'hosting', to: s.email, customerId: s.customer_id, payload: { until: new Date(s.expires_at).toISOString().slice(0, 10) } })) n++
  }
  for (const s of (await db.query(`select id from plan_sites where expires_at < $1::timestamptz - interval '30 days' and draft <> $2::jsonb`, [now, JSON.stringify(blankSite())])).rows) await db.tx(async (q) => {
    for (const t of ['plan_replies', 'plan_guests', 'plan_households', 'plan_site_photos']) await q.query(`delete from ${t} where site_id=$1`, [s.id])
    await q.query(`update plan_sites set published=false, live=null, pass_hash=null, draft=$2 where id=$1`, [s.id, JSON.stringify(blankSite())])
  })
  return n
}
export type SiteView = Awaited<ReturnType<typeof view>>
export { countReplies, type SiteContent }
