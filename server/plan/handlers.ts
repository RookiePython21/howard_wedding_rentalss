// All /api/plan/* routes as Web-standard handlers, so Vercel, local dev and the tests run the same code.
import Stripe from 'stripe'
import { body, fail, ip, json, limited, origin, viewer, type Ctx, type Deps } from './http.js'
import { applyCharge, applySession, entitlements, Mismatch, ownedTier, reconcile, refundUnbuilt, upsertCustomer } from './orders.js'
import { cleanAttribution, cleanEmail, newId, newToken, safeEqual, safePath, sha, sign, unsign } from './security.js'
import { drainMail, enqueue } from './mail.js'
import { CONSENT_PURPOSE, CONSENT_TEXT_VERSION, maySend, queueEraseNotices, queueFollowups } from './followups.js'
import { mailEvent, signedByResend } from './mailevents.js'
import { NOTICE_VERSION } from '../../src/plan/notice.js'
import { adminPage, adminReport } from './admin.js'
import { isEmail, linkOrder, saveLead } from './leads.js'
import { syncAdSpend } from './adspend.js'
import { CURRENCY, hasPlan, includedTiers, isTier, quoteFor, TIERS, WEBSITE_REFUND, type Tier } from '../../src/plan/catalog.js'
export type { Deps } from './http.js'
import { cleanTown, isPick, STATES } from '../../src/plan/budget.js'
import { budgetToken, buildPaid, offerOn, openPlan, queueReminders, readBudgetToken, savePlan } from './workspaces.js'
import { hostedUntil } from '../../src/plan/site.js'
import { guestPage, queueSiteMail, SITE_GET, SITE_POST } from './sites.js'
import { cleanDate, longDate, newWorkspace, parseWorkspace } from '../../src/plan/workspace.js'
import { alertLate, budgetStatus, budgetUpkeep, latestSummary, readdress, runBudget, runMore } from './budgets.js'
import { parseDraft } from '../../src/plan/draft.js'

const publicOrder = (o: any) => ({ order: o.id, status: o.status, tier: o.target, prior: o.prior, subtotalCents: o.subtotal_cents, taxCents: o.tax_cents, paidCents: o.paid_cents, refundedCents: o.refunded_cents, paidAt: o.paid_at }) // eslint-disable-line @typescript-eslint/no-explicit-any

// ---- GET ------------------------------------------------------------------------------------
async function me(x: Ctx) {
  jobsOnVisit(x)
  const { v, headers } = await viewer(x, false)
  const tier = v ? ownedTier(await entitlements(x.db, v)) : null
  return json({
    tier, verifiedEmail: !!v?.customerId, forSale: x.config.forSale, checkoutEnabled: x.config.checkoutEnabled, testMode: !x.config.live, mailEnabled: !!(x.config.mailKey && x.config.mailFrom), budgetsOpen: budgetsOpen(x),
    refundTerms: x.config.refundTerms || null, taxEnabled: x.config.taxEnabled, supportEmail: x.config.supportEmail,
    quotes: Object.fromEntries((Object.keys(TIERS) as Tier[]).map((t) => [t, quoteFor(t, tier)])),
  }, 200, headers)
}

async function order(x: Ctx) {
  const { v } = await viewer(x, false)
  const id = x.url.searchParams.get('order') ?? ''
  const o = v && (await x.db.query(`select * from plan_orders where id=$1 and (session_hash=$2 or ($3::text is not null and customer_id=$3))`, [id, v.hash, v.customerId])).rows[0]
  if (!o) return fail(404, 'not_found', 'We could not find that order in this browser. Use “Find my purchases” to sign in by email.')
  let status = o.status
  // The webhook is the main path. If it is late, look the session up directly rather than trust the redirect.
  if (['open', 'processing'].includes(status) && o.checkout_id && !(await limited(x.db, 'order-check', o.id, 20, 600))) {
    await applySession(x.db, x.stripe, x.config, o.checkout_id).catch(() => undefined)
  }
  const fresh = (await x.db.query(`select * from plan_orders where id=$1`, [o.id])).rows[0]
  status = fresh.status
  // The browser Purchase event may fire once per live order; the server copy uses the same event ID.
  let purchase = null
  if (status === 'paid' && fresh.livemode && !fresh.browser_reported_at) {
    const claimed = await x.db.query(`update plan_orders set browser_reported_at=now() where id=$1 and browser_reported_at is null returning id`, [o.id])
    if (claimed.rows.length) purchase = { eventId: o.id, valueCents: fresh.subtotal_cents, currency: 'USD', sku: fresh.target }
  }
  return json({ ...publicOrder(fresh), purchase })
}

async function files(x: Ctx) {
  const { v } = await viewer(x, false)
  const ents = v ? await entitlements(x.db, v) : []
  const tier = ownedTier(ents)
  if (!v || !tier) return fail(401, 'sign_in', 'No purchases found in this browser.')
  const best = ents.find((e) => e.tier === tier)!
  const rows = (await x.db.query(`select id,tier,version,sha256,name,label,mime,size from plan_files where active and tier = any($1::text[]) order by sort,name`, [includedTiers(tier)])).rows
  const exp = Date.now() + 10 * 60_000
  return json({ tier, files: rows.map((f) => ({ ...f, url: `/api/plan/download?t=${sign({ f: f.id, o: best.order_id, s: v.hash, exp }, x.config.signingSecret)}` })), expiresAt: new Date(exp).toISOString() })
}

async function download(x: Ctx) {
  const t = unsign<{ f: string; o: string; s: string; exp: number }>(x.url.searchParams.get('t') ?? '', x.config.signingSecret)
  if (!t?.f) return fail(403, 'expired', 'This download link has expired. Go back to your files for a fresh one.')
  if (await limited(x.db, 'download', t.s, 120, 3600)) return fail(429, 'slow_down', 'Too many downloads. Please try again in an hour.')
  const ent = (await x.db.query(`select tier from plan_entitlements where order_id=$1 and status='active'`, [t.o])).rows[0] // refunds take effect immediately
  const f = (await x.db.query(`select * from plan_files where id=$1 and active`, [t.f])).rows[0]
  if (!ent || !f || !includedTiers(ent.tier).includes(f.tier)) return fail(403, 'no_access', 'This file is not part of an active purchase.')
  await x.db.query(`insert into plan_downloads(file_id,order_id,session_hash) values($1,$2,$3)`, [f.id, t.o, t.s])
  await x.db.query(`insert into plan_events(name,session_hash,order_id,sku) values('file_open',$1,$2,$3)`, [t.s, t.o, f.tier])
  const bytes = new Uint8Array(f.body)
  return new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 65536) c.enqueue(bytes.subarray(i, i + 65536)); c.close() } }), {
    headers: { 'Content-Type': f.mime, 'Content-Length': String(bytes.length), 'Content-Disposition': `attachment; filename="${f.name}"`, 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' },
  })
}

// ---- POST -----------------------------------------------------------------------------------
async function checkout(x: Ctx) {
  if (await limited(x.db, 'checkout', ip(x.req), 15, 600)) return fail(429, 'slow_down', 'Too many tries. Please wait a few minutes.')
  if (!x.config.checkoutEnabled) return fail(503, 'closed', 'Checkout is not open yet.')
  const b = await body(x.req)
  const key = typeof b.idempotencyKey === 'string' && /^[\w-]{16,64}$/.test(b.idempotencyKey) ? b.idempotencyKey : null
  if (!isTier(b.tier) || !key) return fail(400, 'bad_request', 'Choose a product and try again.')
  const target: Tier = b.tier
  if (!x.config.forSale.includes(target)) return fail(410, 'off_sale', 'This is no longer on sale. If you bought it, sign in by email to open it.')
  const promise = target === 'website' ? WEBSITE_REFUND : x.config.refundTerms
  const { v, headers } = await viewer(x, true)
  const attribution = cleanAttribution(b.attribution) // the browser sends the last paid click, for seven days
  const returnPath = safePath(b.returnPath, TIERS[target].route)

  // The $27 plan may be bought while the free search runs. Once we know we cannot price it, it is not for sale.
  // The search on her screen may have been opened in another session, so the page sends signed proof of it.
  const proof = target === 'budget' ? readBudgetToken(x.config, b.search) : null
  if (proof) await x.db.query(`update plan_sessions set budget_id=$2 where id_hash=$1 and not exists(select 1 from plan_budgets where id=plan_sessions.budget_id) and exists(select 1 from plan_budgets where id=$2)`, [v!.hash, proof])
  const search = target === 'budget' ? (await x.db.query(`select b.* from plan_budgets b left join plan_sessions s on s.budget_id=b.id and s.id_hash=$1 where s.id_hash is not null or b.session_hash=$1 or ($2::text is not null and b.customer_id=$2) order by s.id_hash is null, b.created_at desc limit 1`, [v!.hash, v!.customerId])).rows[0] : null, early = search?.status === 'working'
  // The plan is built from the search. Without one it would open blank, so we do not take the money.
  if (target === 'budget' && !search) { const r = fail(409, 'search_first', 'Run the free price check first, so your plan opens with your vendors in it. You have not been charged.'); for (const [k, val] of Object.entries(headers)) r.headers.set(k, val); return r }
  if (search && offerOn(search)?.state === 'thin') return fail(409, 'too_few', `Too few vendors near ${search.town} post their prices, so we can’t build your plan. You have not been charged.`)

  type Out = { res: Response } | { o: any; expire: string[] } // eslint-disable-line @typescript-eslint/no-explicit-any
  const out = await x.db.tx<Out>(async (q) => {
    // One checkout at a time per person, so two tabs cannot both spend the same credit.
    await q.query(`select pg_advisory_xact_lock(hashtext($1))`, [v!.customerId ?? v!.hash])
    // Our own email never replaces the ad that first brought this browser.
    if (Object.keys(attribution).length && !(isEmail(attribution) && v!.attribution?.utm_source)) await q.query(`update plan_sessions set attribution=$2 where id_hash=$1`, [v!.hash, JSON.stringify(attribution)])
    const ents = await entitlements(q, v!)
    const quote = quoteFor(target, ownedTier(ents))
    if (quote.owned) return { res: fail(409, 'already_owned', 'You already have this. Open your files instead.', { quote }) }
    if (b.expectedCents !== quote.dueCents) return { res: fail(409, 'price_changed', 'The price for you has changed. Please check it and continue.', { quote }) }
    const same = (await q.query(`select * from plan_orders where session_hash=$1 and idempotency_key=$2`, [v!.hash, key])).rows[0]
    if (same) {
      if (same.target !== target || same.subtotal_cents !== quote.dueCents) return { res: fail(409, 'key_reused', 'Please try again.') }
      if (!['creating', 'open'].includes(same.status)) return { res: json({ url: `/plan/order?order=${same.id}` }) }
      return { o: same, expire: [] }
    }
    const pending = (await q.query(`select * from plan_orders where status in ('creating','open','processing') and created_at > now() - interval '24 hours' and (session_hash=$1 or ($2::text is not null and customer_id=$2)) order by created_at desc`, [v!.hash, v!.customerId])).rows
    const settling = pending.find((p) => p.status === 'processing')
    if (settling) return { res: fail(409, 'payment_pending', 'A payment is still being confirmed. We will unlock your files as soon as it clears.', { order: settling.id }) }
    const reuse = pending.find((p) => (p.status === 'creating' || (p.status === 'open' && p.checkout_url)) && p.target === target && p.subtotal_cents === quote.dueCents && p.return_path === returnPath && Date.now() - new Date(p.created_at).getTime() < 20 * 60_000)
    if (reuse) return { o: reuse, expire: [] }
    const id = newId('ord')
    const email = ents.at(-1)?.email ?? v!.email ?? undefined
    const params = {
      mode: 'payment', client_reference_id: id, customer_email: email,
      line_items: [{ quantity: 1, price_data: { currency: CURRENCY, unit_amount: quote.dueCents, product: `hwr_plan_${target}`, tax_behavior: 'exclusive' } }],
      metadata: { app: 'hwr_plan', plan_order_id: id, tier: target, prior_tier: quote.prior ?? 'none' },
      payment_intent_data: { metadata: { app: 'hwr_plan', plan_order_id: id }, description: quote.prior ? `${TIERS[target].name} (upgrade from ${TIERS[quote.prior].name})` : TIERS[target].name },
      automatic_tax: { enabled: x.config.taxEnabled },
      submit_type: 'pay', expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
      custom_text: { submit: { message: `One payment, no subscription. For one wedding, shared with your partner and helpers.${quote.prior ? ` The $${(quote.paidCents / 100).toFixed(0)} you paid earlier is already taken off.` : ''}${target === 'website' ? ` Your website is hosted until ${longDate(hostedUntil(new Date()).toISOString().slice(0, 10))}. It does not renew.` : ''}${early ? ` We are still checking prices near ${search!.town}, so you will not see your total first, and it may come out over your number. If too few vendors post prices to build your plan, we refund you automatically.` : ''}${promise ? ` ${promise}` : ''}` } },
      success_url: `${origin(x)}/plan/order?order=${id}`, cancel_url: `${origin(x)}${returnPath}?checkout=canceled`,
    }
    await q.query(
      `insert into plan_orders(id,customer_id,session_hash,idempotency_key,target,prior,currency,subtotal_cents,status,checkout_params,return_path,attribution,early_budget) values($1,$2,$3,$4,$5,$6,$7,$8,'creating',$9,$10,$11,$12)`,
      [id, v!.customerId, v!.hash, key, target, quote.prior, CURRENCY, quote.dueCents, JSON.stringify(params), returnPath, JSON.stringify(attribution), early ? search!.id : null])
    await linkOrder(q, id)
    await q.query(`insert into plan_events(dedupe,name,session_hash,order_id,sku,route,creative,attribution) values($1,'checkout_start',$2,$3,$4,$5,$6,$7)`, [`start:${id}`, v!.hash, id, target, returnPath, attribution.utm_content ?? null, JSON.stringify(attribution)])
    return { o: { id, status: 'creating', checkout_params: JSON.parse(JSON.stringify(params)) }, expire: pending.map((p) => p.checkout_id).filter(Boolean) }
  })
  if ('res' in out) { for (const [k, val] of Object.entries(headers)) out.res.headers.set(k, val); return out.res }
  // Close older open checkouts before offering a new one. If one was just paid, stop here.
  for (const sid of out.expire) {
    try { await x.stripe.checkout.sessions.expire(sid) } catch { /* already finished */ }
    const r = await applySession(x.db, x.stripe, x.config, sid).catch(() => 'error')
    if (r !== 'expired') {
      await x.db.query(`update plan_orders set status='expired' where id=$1 and status='creating'`, [out.o.id])
      return fail(409, 'price_changed', 'An earlier checkout was just completed. Please check your files and continue.', { quote: quoteFor(target, ownedTier(await entitlements(x.db, v!))) })
    }
  }
  if (out.o.checkout_url) return json({ url: out.o.checkout_url }, 200, headers)
  try {
    const s = await x.stripe.checkout.sessions.create(out.o.checkout_params as Stripe.Checkout.SessionCreateParams, { idempotencyKey: out.o.id })
    await x.db.query(`update plan_orders set checkout_id=$2, checkout_url=$3, status=case when status='creating' then 'open' else status end where id=$1`, [out.o.id, s.id, s.url])
    return json({ url: s.url }, 200, headers)
  } catch (e) {
    console.error('plan checkout: Stripe error', (e as Stripe.errors.StripeError).type, (e as Stripe.errors.StripeError).code)
    return fail(502, 'stripe', 'We could not open checkout. You have not been charged. Please try again.')
  }
}

async function webhook(x: Ctx) {
  const raw = await x.req.text()
  let ev: Stripe.Event
  try { ev = x.stripe.webhooks.constructEvent(raw, x.req.headers.get('stripe-signature') ?? '', x.config.webhookSecret) } catch { return fail(400, 'signature', 'Invalid signature') }
  const receipt = { id: ev.id, type: ev.type }
  try {
    let result = 'ignored'
    if (ev.type.startsWith('checkout.session.')) result = await applySession(x.db, x.stripe, x.config, (ev.data.object as Stripe.Checkout.Session).id, receipt)
    else if (ev.type === 'charge.refunded') result = await applyCharge(x.db, x.stripe, (ev.data.object as Stripe.Charge).id, receipt)
    else if (ev.type.startsWith('charge.dispute.')) { const d = ev.data.object as Stripe.Dispute; result = await applyCharge(x.db, x.stripe, typeof d.charge === 'string' ? d.charge : d.charge.id, receipt) }
    if (result === 'paid') await afterPaid(x, (ev.data.object as Stripe.Checkout.Session).client_reference_id ?? '')
    return json({ received: true, result })
  } catch (e) {
    if (e instanceof Mismatch) { console.error('plan webhook: mismatch', ev.id); return json({ received: true, result: 'mismatch' }) }
    console.error('plan webhook: will retry', ev.id, ev.type)
    return fail(500, 'retry', 'Try again')
  }
}

async function afterPaid(x: Ctx, orderId: string) {
  await drainMail(x.db, x.config, 1, `receipt:${orderId}`).catch(() => undefined)
  await keepPromise(x) // the search may have ended while they were typing their card number
  if (x.config.live && x.config.metaCapiToken && x.config.metaPixelId) {
    const o = (await x.db.query(`select * from plan_orders where id=$1`, [orderId])).rows[0]
    // No name, email or wedding details: click ID and order value only.
    await fetch(`https://graph.facebook.com/v21.0/${x.config.metaPixelId}/events`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${x.config.metaCapiToken}` },
      body: JSON.stringify({ data: [{ event_name: 'Purchase', event_id: o.id, event_time: Math.floor(Date.now() / 1000), action_source: 'website', event_source_url: `${origin(x)}/plan/order`,
        user_data: { ...(o.attribution?.fbclid ? { fbc: `fb.1.${new Date(o.created_at).getTime()}.${o.attribution.fbclid}` } : {}), external_id: [sha(o.session_hash)] },
        custom_data: { currency: 'USD', value: o.subtotal_cents / 100, content_ids: [o.target], content_type: 'product' } }] }),
    }).catch(() => undefined)
  }
}

async function restore(x: Ctx) {
  const b = await body(x.req)
  const email = cleanEmail(b.email)
  if (!email) return fail(400, 'email', 'Enter the email address you used at checkout.')
  if (await limited(x.db, 'restore-ip', ip(x.req), 10, 3600) || await limited(x.db, 'restore-email', email, 4, 3600)) return fail(429, 'slow_down', 'Too many tries. Please wait an hour or contact support.')
  const cust = (await x.db.query(`select c.id from plan_customers c where c.email=$1 and (exists(select 1 from plan_entitlements e where e.customer_id=c.id) or exists(select 1 from plan_members m where m.customer_id=c.id))`, [email])).rows[0]
  if (cust) {
    const token = newToken()
    await x.db.query(`insert into plan_restore_tokens(token_hash,customer_id,next_path,expires_at) values($1,$2,$3,now()+interval '30 minutes')`, [sha(token), cust.id, safePath(b.next, '/plan/access')])
    const dedupe = `restore:${sha(token).slice(0, 24)}`
    await enqueue(x.db, { dedupe, template: 'restore', to: email, customerId: cust.id, payload: { token } })
    await drainMail(x.db, x.config, 1, dedupe).catch(() => undefined)
  }
  return json({ message: 'If that address has a purchase, a sign-in link is on its way.' }) // same answer either way
}

async function exchange(x: Ctx) {
  if (await limited(x.db, 'exchange', ip(x.req), 20, 3600)) return fail(429, 'slow_down', 'Too many tries. Please wait an hour.')
  const b = await body(x.req)
  const { v, headers } = await viewer(x, true)
  const next = typeof b.token === 'string' && b.token.length < 100 ? await x.db.tx(async (q) => {
    const t = (await q.query(`update plan_restore_tokens set used_at=now() where token_hash=$1 and used_at is null and expires_at>now() returning *`, [sha(b.token)])).rows[0]
    if (!t) return null
    await q.query(`update plan_customers set email_verified_at=now() where id=$1`, [t.customer_id])
    await q.query(`update plan_sessions set customer_id=$2 where id_hash=$1`, [v!.hash, t.customer_id])
    return t.next_path as string
  }) : null
  return next ? json({ ok: true, next }, 200, headers) : fail(400, 'link', 'This link was already used or has expired. Ask for a new one below.')
}

/** `notice` comes from the page that shows the line about tips and offers. `marketing` is the old tick box, still open in some browsers.
 *  Someone who unsubscribed is not signed up again by asking for another budget. */
async function optIn(x: Ctx, b: Record<string, unknown>, customerId: string, session: string) {
  const seen = b.notice === NOTICE_VERSION
  if (!seen && b.marketing !== true) return
  const r = await x.db.query(`insert into plan_consents(customer_id,purpose,text_version) select $1,$2,$3 where not exists(select 1 from plan_consents where customer_id=$1 and purpose=$2 and ($4 or withdrawn_at is null)) returning id`, [customerId, CONSENT_PURPOSE, seen ? NOTICE_VERSION : CONSENT_TEXT_VERSION, seen])
  if (r.rows.length) await x.db.query(`insert into plan_events(name,session_hash) values('marketing_opt_in',$1)`, [session])
}

/** The browser asks not to be tracked. */
const optedOut = (x: Ctx) => x.req.headers.get('sec-gpc') === '1' || x.req.headers.get('dnt') === '1'
const budgetsOpen = (x: Ctx) => !!(x.findVendors && x.config.budgetDailyUsd > 0 && x.config.mailKey && x.config.mailFrom)
const startBudget = (x: Ctx, id: string) => x.background(runBudget(x, id).catch((e) => console.error('plan budget: run failed', String((e as Error).message).slice(0, 200))).then(() => keepPromise(x)))
/** Refunds anyone who paid before their search ended and turned out to be in a town we cannot price. */
const keepPromise = async (x: Ctx) => {
  try { if (await refundUnbuilt(x.db, x.stripe, x.config)) await drainMail(x.db, x.config, 5) } catch (e) { console.error('plan refund: check failed', String((e as Error).message).slice(0, 200)) }
  await deliver(x)
}
/** Fills every paid plan and starts its second search, whether or not the buyer has opened it. */
async function deliver(x: Ctx) {
  try {
    const { more, ...r } = await buildPaid(x.db, x.config)
    for (const id of more) secondSearch(x, id)
    return r
  } catch (e) { console.error('plan build: check failed', String((e as Error).message).slice(0, 200)); return null }
}
const secondSearch = (x: Ctx, id: string) => { if (x.findVendors?.second && x.config.budgetDailyUsd > 0) x.background((async () => { if (!(await limited(x.db, 'more-kick', id, 1, 60))) await runMore(x, id) })().catch((e) => console.error('plan: second search failed', String((e as Error).message).slice(0, 200)))) }

/** Free town budget. Answers at once; the search runs on and the budget goes out by email. */
async function budget(x: Ctx) {
  const b = await body(x.req, 5000)
  // People often type the state into the town box: "Statesville, NC".
  const typed = typeof b.town === 'string' && STATES.includes(b.state) ? b.town.trim().replace(new RegExp(`(,\\s*|\\s+)${b.state}\\.?$`, 'i'), '') : b.town
  const town = cleanTown(typed), email = cleanEmail(b.email), guests = b.guests
  const categories = Array.isArray(b.categories) ? [...new Set(b.categories.filter(isPick))] : []
  if (!town || !STATES.includes(b.state)) return fail(400, 'town', 'Enter the town and state for your wedding.')
  if (!Number.isInteger(guests) || guests < 1 || guests > 5000) return fail(400, 'guests', 'Enter a guest count from 1 to 5,000.')
  const money = b.budget, date = b.date ? cleanDate(b.date) : ''
  if (!Number.isInteger(money) || money < 1 || money > 10_000_000) return fail(400, 'budget', 'Enter what you hope to spend in total, in whole dollars. Your best guess is fine.')
  if (b.date && !date) return fail(400, 'date', 'Check the wedding date, or leave it empty.')
  if (!categories.length) return fail(400, 'categories', 'Pick at least one thing you need.')
  if (!email) return fail(400, 'email', 'Enter a valid email address.')
  if (!budgetsOpen(x)) return fail(503, 'closed', 'Budgets are not open right now. Please try again later.')
  // Phone companies put many customers behind one address, so this is loose. The daily search limit caps the cost.
  if (await limited(x.db, 'budget-ip', ip(x.req), 30, 3600)) return fail(429, 'slow_down', 'We have had a lot of requests from your connection. Please try again in an hour.')
  if (await limited(x.db, 'budget-email', email, 4, 86400)) return fail(429, 'slow_down', 'We already made a few budgets for this email today. Please try again tomorrow.')
  const { v, headers } = await viewer(x, true)
  const customerId = await upsertCustomer(x.db, email), id = newId('bud')
  await optIn(x, b, customerId, v!.hash)
  await x.db.query(`insert into plan_budgets(id,customer_id,session_hash,town,state,guests,categories,budget_cents,wedding_date) values($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [id, customerId, v!.hash, town, b.state, guests, JSON.stringify(categories), money * 100, date || null])
  await x.db.query(`update plan_sessions set budget_id=$2 where id_hash=$1`, [v!.hash, id])
  await saveLead(x.db, { customerId, session: v!.hash, how: 'budget', clicked: b.attribution, optedOut: optedOut(x) })
  await x.db.query(`insert into plan_events(name,session_hash) values('requested_budget',$1)`, [v!.hash])
  startBudget(x, id)
  return json({ id, total: categories.length, search: budgetToken(x.config, id) }, 200, headers)
}
/** "Wrong email? Change it": only from the browser that asked, and only for a day. */
async function budgetEmail(x: Ctx) {
  const b = await body(x.req, 2000), email = cleanEmail(b.email), id = typeof b.id === 'string' ? b.id : '', { v } = await viewer(x, false)
  if (!email) return fail(400, 'email', 'Enter a valid email address.')
  const was = v && (await x.db.query(`select c.email from plan_budgets b join plan_customers c on c.id=b.customer_id where b.id=$1 and b.session_hash=$2 and b.created_at > now()-interval '1 day'`, [id, v.hash])).rows[0]
  if (!was) return fail(404, 'not_found', 'We could not find that budget in this browser. You can ask for a new one.')
  if (was.email === email) return fail(400, 'same', 'That is the address we already have. Check your spam folder too.')
  if (await limited(x.db, 'budget-fix', id, 3, 86400) || await limited(x.db, 'budget-email', email, 4, 86400)) return fail(429, 'slow_down', `Too many changes. Write to ${x.config.supportEmail} and we will send it.`)
  const customerId = await upsertCustomer(x.db, email)
  await optIn(x, b, customerId, v!.hash)
  await readdress(x, id, customerId)
  return json({ email })
}
async function budgetProgress(x: Ctx) {
  const { v } = await viewer(x, false), id = x.url.searchParams.get('id') ?? ''
  const s = v && await budgetStatus(x, id, v.hash)
  if (!s) return fail(404, 'not_found', 'We could not find that budget in this browser.')
  if (s.idle) await nudge(x, id)
  return json({ status: s.status, done: s.done, total: s.total })
}
/** Picks up a search that died or was put off. The first seconds are left alone so the first run can claim its work. */
const nudge = async (x: Ctx, id: string) => { if (!(await limited(x.db, 'budget-kick', id, 1, 60))) startBudget(x, id) }
async function myBudget(x: Ctx) {
  const { v } = await viewer(x, false)
  return json((v && await latestSummary(x, v.hash)) ?? { id: null, status: 'none', summary: null, offer: null, wait: null })
}
/** Their number, what they will not give up and their guest count, for the budget open in this browser. Answers with the new offer. Free, as often as they like. */
async function wishes(x: Ctx) {
  const b = await body(x.req, 2000), { v } = await viewer(x, false)
  const money = b.budget ?? null, guests = b.guests ?? null, keep = Array.isArray(b.keep) ? [...new Set(b.keep.filter(isPick))] : null
  if (money !== null && (!Number.isInteger(money) || money < 1 || money > 10_000_000)) return fail(400, 'budget', 'Enter your budget in whole dollars.')
  if (guests !== null && (!Number.isInteger(guests) || guests < 1 || guests > 5000)) return fail(400, 'guests', 'Enter a guest count from 1 to 5,000.')
  if (await limited(x.db, 'wishes', ip(x.req), 120, 3600)) return fail(429, 'slow_down', 'Too many changes. Please wait an hour.')
  const r = v && (await x.db.query(`update plan_budgets set budget_cents=coalesce($2,budget_cents), guests=coalesce($3,guests), keep=coalesce($4,keep), result=case when $3::int is null or result is null then result else jsonb_set(result,'{guests}',to_jsonb($3::int)) end
    where id=(select budget_id from plan_sessions where id_hash=$1) returning id`, [v.hash, money === null ? null : money * 100, guests, keep && JSON.stringify(keep)])).rows[0]
  return r ? json(await latestSummary(x, v!.hash)) : fail(404, 'not_found', 'We could not find your free budget in this browser. Please run it again.')
}
/** The link in the budget email: shows those numbers in this browser too. */
async function claim(x: Ctx) {
  if (await limited(x.db, 'claim', ip(x.req), 40, 3600)) return fail(429, 'slow_down', 'Too many tries. Please wait an hour.')
  const id = readBudgetToken(x.config, (await body(x.req, 2000)).token)
  if (!id || !(await x.db.query(`select 1 from plan_budgets where id=$1`, [id])).rows.length) return fail(400, 'link', 'This link has expired. You can ask for a new free budget.')
  const { v, headers } = await viewer(x, true)
  await x.db.query(`update plan_sessions set budget_id=$2 where id_hash=$1`, [v!.hash, id])
  return json((await latestSummary(x, v!.hash))!, 200, headers)
}

// ---- The paid planner -----------------------------------------------------------------------
async function owner(x: Ctx) {
  const { v } = await viewer(x, false), ents = v ? await entitlements(x.db, v) : [], tier = ownedTier(ents)
  return v && hasPlan(tier) ? { v, ents } : null
}
const locked = () => fail(401, 'sign_in', 'We could not find a planner in this browser.')
async function plan(x: Ctx) {
  const o = await owner(x); if (!o) return locked()
  const p = await openPlan(x.db, o.v, o.ents)
  if (p.waiting && x.findVendors && (await budgetStatus(x, p.waiting, null))?.idle) await nudge(x, p.waiting)
  const more = !!p.more && !!x.findVendors?.second && x.config.budgetDailyUsd > 0
  if (more) secondSearch(x, p.more!)
  return json({ ...p, more })
}
async function save(x: Ctx) {
  const o = await owner(x); if (!o) return locked()
  if (await limited(x.db, 'plan-save', o.v.hash, 1500, 3600)) return fail(429, 'slow_down', 'Too many changes at once. Please wait a few minutes.')
  const b = await body(x.req, 600_000), data = b.reset === true ? newWorkspace({ today: new Date().toISOString().slice(0, 10) }) : parseWorkspace(b.plan)
  if (!data || typeof b.id !== 'string' || !Number.isInteger(b.rev)) return fail(400, 'plan', 'We could not read your plan. Reload the page and try again.')
  // Erasing also forgets which searches were copied in, but not the searches themselves, so an erased plan stays empty.
  if (b.reset === true) data.built = {}
  if (b.reset === true) data.imported = (await x.db.query(`select id from plan_budgets where session_hash=$1 or ($2::text is not null and customer_id=$2) or id=(select budget_id from plan_sessions where id_hash=$1)`, [o.v.hash, o.v.customerId])).rows.map((r) => r.id as string)
  const r = await savePlan(x.db, o.v, b.id, b.rev, data)
  if (!r) return locked()
  return 'conflict' in r ? fail(409, 'changed', 'This plan was changed on another device.', r.conflict) : json({ ...r, ...(b.reset === true ? { plan: data } : {}) })
}

async function report(x: Ctx) {
  const b = await body(x.req)
  const email = cleanEmail(b.email); const draft = parseDraft(b.draft)
  if (!email) return fail(400, 'email', 'Enter a valid email address.')
  if (!draft) return fail(400, 'draft', 'We could not read your report. Download it instead.')
  if (await limited(x.db, 'report-ip', ip(x.req), 6, 3600) || await limited(x.db, 'report-email', email, 3, 3600)) return fail(429, 'slow_down', 'Too many tries. Download the report instead.')
  if (!x.config.mailKey || !x.config.mailFrom) return fail(503, 'mail_off', 'Email is not available right now. You can download the report instead.')
  const { v, headers } = await viewer(x, true)
  const pdf = Buffer.from(await x.reportPdf(draft)).toString('base64')
  const customerId = await upsertCustomer(x.db, email)
  await optIn(x, b, customerId, v!.hash)
  await saveLead(x.db, { customerId, session: v!.hash, how: 'report', clicked: b.attribution, optedOut: optedOut(x) })
  const dedupe = `report:${newId('r')}`
  await enqueue(x.db, { dedupe, template: 'report', to: email, customerId, payload: { pdf } }) // attachment is erased once sent
  await x.db.query(`insert into plan_events(name,session_hash) values('requested_email',$1)`, [v!.hash])
  const sent = await drainMail(x.db, x.config, 1, dedupe)
  return json({ status: sent.sent ? 'sent' : 'retrying' }, 200, headers)
}

const EVENTS = ['landing_view', 'report_start', 'report_complete', 'report_download', 'sample_open', 'offer_view', 'upgrade_click']
async function event(x: Ctx) {
  const b = await body(x.req, 5000)
  if (!EVENTS.includes(b.name)) return fail(400, 'event', 'Unknown event')
  if (optedOut(x)) return json({ ok: true, recorded: false })
  if (await limited(x.db, 'event', ip(x.req), 200, 3600)) return json({ ok: true, recorded: false })
  const { v, headers } = await viewer(x, true)
  const a = cleanAttribution(b.attribution)
  const ours = a.utm_medium === 'email' && !!v!.attribution?.utm_source // the ad that first brought them keeps the credit
  if (Object.keys(a).length && !ours && JSON.stringify(a) !== JSON.stringify(v!.attribution)) await x.db.query(`update plan_sessions set attribution=$2 where id_hash=$1`, [v!.hash, JSON.stringify(a)])
  const click = a
  const variant = typeof b.variant === 'string' ? b.variant.replace(/[^\w:-]/g, '').slice(0, 40) : null
  await x.db.query(`insert into plan_events(name,session_hash,sku,route,creative,variant,attribution) values($1,$2,$3,$4,$5,$6,$7)`, [b.name, v!.hash, isTier(b.sku) ? b.sku : null, safePath(b.route, '/plan'), click.utm_content ?? null, variant, JSON.stringify(click)])
  return json({ ok: true, recorded: true }, 200, headers)
}

async function mailHook(x: Ctx) {
  const raw = await x.req.text()
  if (raw.length > 50_000 || !signedByResend(raw, x.req.headers, x.config.mailWebhookSecret)) return fail(400, 'signature', 'Not allowed')
  await mailEvent(x.db, x.config, JSON.parse(raw))
  return json({ ok: true })
}
const DOT = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
/** The dot in a sales email. Some mail apps load it by themselves, so opens are a rough guide. */
async function seen(x: Ctx) {
  const t = unsign<{ k: string; m: string; exp: number }>(x.url.searchParams.get('m') ?? '', x.config.signingSecret)
  if (t?.k === 'seen') await x.db.query(`update plan_mail set opened_at=now() where id=$1 and commercial and opened_at is null`, [t.m])
  return new Response(new Uint8Array(DOT), { headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'private, no-store' } })
}
async function unsubscribe(x: Ctx) {
  const t = unsign<{ k: string; c: string; exp: number }>(x.url.searchParams.get('t') ?? '', x.config.signingSecret)
  const page = (msg: string, status = 200) => new Response(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Email preferences</title><body style="font:17px/1.5 sans-serif;max-width:32rem;margin:15vh auto;padding:0 20px">${msg}</body></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
  if (t?.k !== 'unsub') return page(`<h1>That link did not work</h1><p>Write to ${x.config.supportEmail} and we will remove you.</p>`, 400)
  // GET only shows the button: mail scanners open links, and one must not unsubscribe someone by accident.
  if (x.req.method === 'GET') return page('<h1>Stop planning tips?</h1><p>You will still get receipts and sign-in links.</p><form method="post"><button style="font:inherit;padding:12px 24px">Unsubscribe</button></form>')
  await x.db.query(`update plan_consents set withdrawn_at=now() where customer_id=$1 and purpose=$2 and withdrawn_at is null`, [t.c, CONSENT_PURPOSE])
  await x.db.query(`update plan_mail set status='canceled', payload=null where customer_id=$1 and commercial and status in ('queued','retry')`, [t.c])
  return page('<h1>You are unsubscribed</h1><p>You will still get receipts and sign-in links.</p>')
}

const ours = (x: Ctx) => !!x.config.cronSecret && safeEqual(x.req.headers.get('authorization') ?? '', `Bearer ${x.config.cronSecret}`)
/** The shop calls itself here to carry on with a budget whose searches ran out of time. */
async function resume(x: Ctx) {
  if (!ours(x)) return fail(401, 'auth', 'Not allowed')
  const { id, more } = await body(x.req, 500)
  if (typeof id === 'string') { if (more === true) x.background(runMore(x, id).catch((e) => console.error('plan: second search failed', String((e as Error).message).slice(0, 200)))); else startBudget(x, id) }
  return json({ ok: true })
}
async function cron(x: Ctx) { return ours(x) ? json(await runJobs(x)) : fail(401, 'auth', 'Not allowed') }
/** Outside schedulers can start late or not at all, so page visits also start the job, at most once every 10 minutes. */
const jobsOnVisit = (x: Ctx) => { if (x.config.jobsOnVisit) x.background((async () => { if (!(await limited(x.db, 'jobs', 'all', 1, 600))) await runJobs(x) })().catch((e) => console.error('plan jobs failed', String((e as Error).message).slice(0, 200)))) }
async function runJobs(x: Ctx) {
  const reconciled = await reconcile(x.db, x.stripe, x.config)
  await x.db.query(`update plan_mail set status='retry' where status='sending' and created_at < now() - interval '15 minutes'`)
  const reminders = await queueReminders(x.db)
  const queued = await queueFollowups(x.db, x.config) + await queueEraseNotices(x.db, x.config) + await queueSiteMail(x.db)
  const late = await alertLate(x), refunded = await refundUnbuilt(x.db, x.stripe, x.config)
  const plans = await deliver(x)
  const mail = await drainMail(x.db, x.config, 20, undefined, (m) => maySend(x.db, x.config, m))
  for (const id of await budgetUpkeep(x)) startBudget(x, id)
  await x.db.query(`update plan_mail set payload=null, to_email=null, status=case when status='sent' then status else 'failed' end where template in ('report','budget','reminder','late','erase','replies','hosting','partner') and created_at < now() - make_interval(days=>$1)`, [x.config.retentionDays])
  await x.db.query(`delete from plan_restore_tokens where expires_at < now() - interval '1 day'`)
  await x.db.query(`delete from plan_rate_limits where resets_at < now()`)
  // Meta being down must not hold up anything above. The dashboard shows when spend was last read.
  const spend = x.config.metaAdsToken && !(await limited(x.db, 'ad-spend', 'all', 1, 3 * 3600)) ? await syncAdSpend(x.db, x.config).catch((e) => { console.error('plan ad spend: not read', String((e as Error).message).slice(0, 200)); return null }) : null
  return { reconciled, reminders, queued, late, refunded, plans, mail, spend }
}

async function admin(x: Ctx) {
  const auth = x.req.headers.get('authorization') ?? ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : auth.startsWith('Basic ') ? Buffer.from(auth.slice(6), 'base64').toString().split(':').slice(1).join(':') : ''
  if (await limited(x.db, 'admin', ip(x.req), 60, 600)) return fail(429, 'slow_down', 'Too many tries')
  if (x.config.adminToken.length < 24 || !safeEqual(token, x.config.adminToken)) return new Response('Sign in required', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Planning shop"', 'Cache-Control': 'no-store' } })
  const spend = Object.fromEntries([...x.url.searchParams].filter(([k, v]) => k.startsWith('spend_') && /^\d+(\.\d{1,2})?$/.test(v)).map(([k, v]) => [k.slice(6), Math.round(Number(v) * 100)]))
  const data = await adminReport(x.db, x.config, spend)
  return x.url.searchParams.get('format') === 'json' ? json(data) : new Response(adminPage(data), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' } })
}

const ROUTES: Record<string, Record<string, (x: Ctx) => Promise<Response>>> = {
  GET: { ...SITE_GET, me, 'budget-status': budgetProgress, 'my-budget': myBudget, plan, order, files, download, unsubscribe, seen, cron, admin },
  POST: { ...SITE_POST, wishes, budget, 'budget-email': budgetEmail, resume, claim, plan: save, checkout, webhook, restore, exchange, 'report-email': report, event, unsubscribe, 'mail-events': mailHook },
}
export async function handle(req: Request, deps: Deps): Promise<Response> {
  const url = new URL(req.url)
  // A couple's website: /w/emma-and-jack. Vercel may hand us either the address the guest used or the one it was sent on to.
  const guest = url.pathname.startsWith('/w/') ? url.pathname.slice(3) : url.pathname === '/api/plan/w' ? url.searchParams.get('path') ?? '' : null
  if (guest !== null && req.method === 'GET') return guestPage({ ...deps, req, url }, guest)
  const name = url.pathname.replace(/^\/api\/plan\//, '').replace(/\/$/, '')
  const fn = ['GET', 'POST'].includes(req.method) && Object.keys(ROUTES[req.method]).includes(name) ? ROUTES[req.method][name] : null
  if (!fn) return fail(404, 'not_found', 'Not found')
  // Browsers send Origin on cross-site posts; Stripe and one-click unsubscribe do not need this check.
  const from = req.headers.get('origin')
  if (req.method === 'POST' && !['webhook', 'unsubscribe', 'mail-events'].includes(name) && from && from !== url.origin && from !== deps.config.origin) return fail(403, 'origin', 'Not allowed')
  try { return await fn({ ...deps, req, url }) } catch (e) {
    if (e instanceof SyntaxError || e instanceof RangeError) return fail(400, 'bad_request', 'We could not read that request.')
    console.error('plan api error', name, (e as Error).message?.slice(0, 200))
    return fail(500, 'server', 'Something went wrong on our side. Please try again.')
  }
}
