// Real Stripe sandbox checkouts through the hosted page, with test cards only.
// node --env-file=<env> tests/plan/browser/purchase.mjs <base> <private dist> <screenshot folder>
import { readFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import Stripe from 'stripe'

const [base, files, out] = process.argv.slice(2)
const key = process.env.STRIPE_TEST_SECRET_KEY ?? ''
if (!key.startsWith('sk_test_') && !key.startsWith('rk_test_')) throw new Error('test key only')
const stripe = new Stripe(key, { apiVersion: '2024-06-20' })
const man = JSON.parse(readFileSync(`${files}/manifest.json`, 'utf8'))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const block = ['google-analytics.com', 'googletagmanager.com', 'facebook.net', 'facebook.com'].map((h) => `MAP *.${h} 127.0.0.1`).join(', ')
const launch = () => puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: [`--host-resolver-rules=${block}`] })
let bad = 0
let n = 0
const ok = (v, m) => { n++; console.log(v ? 'ok  ' : 'FAIL', m); if (!v) bad++ }
const ROUTE = { venue: 'venues', budget: 'budget-planner', planner: 'planner', complete: 'handoff', website: 'website' }
const INCLUDES = { venue: ['venue'], budget: ['venue'], planner: ['venue', 'planner'], complete: ['venue', 'planner', 'complete'], website: ['venue', 'planner', 'complete'] }

// Stripe draws parts of its form in frames and changes the markup, so look for each field everywhere.
async function find(t, sels, ms = 25000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    for (const f of t.frames().filter((x) => !/hcaptcha|pay.google|stripethirdparty|m.stripe|controller|m-outer|payment-request/.test(x.url().split(/[?#]/)[0]))) for (const q of sels) {
      let e = null
      try { e = await f.$(q) } catch { /* the frame was replaced */ }
      if (e && (await e.isVisible().catch(() => false))) return e
    }
    await wait(250)
  }
  if (ms > 5000) throw new Error(`not found: ${sels[0]}`)
  return null
}
// Survives the page being swapped out while we look at it.
async function until(fn, ms, what) {
  const end = Date.now() + ms
  while (Date.now() < end) { try { if (await fn()) return } catch { /* mid-navigation */ } await wait(250) }
  throw new Error(`timed out waiting for ${what}`)
}
// Stripe sometimes switches to another payment method after the card is in. If the card box is gone and we are still there, go again.
async function pay(t, card, email) {
  let amount
  for (let i = 0; i < 4; i++) { amount = await payOnce(t, card, email); for (let k = 0; k < 16 && t.url().startsWith('https://checkout.stripe.com'); k++) await wait(500); if (!t.url().startsWith('https://checkout.stripe.com') || (await find(t, CARD, 500))) break }
  return amount
}
async function payOnce(t, card, email) {
  const t0 = Date.now(); const step = (m) => process.env.SHOTS && console.log('     ', m, Date.now() - t0, 'ms')
  await until(async () => t.url().startsWith('https://checkout.stripe.com'), 30000, 'Stripe page')
  await find(t, ['[data-testid="payment-form-submit-button"]', '[data-testid="hosted-payment-submit-button"]', 'button[type=submit]', '::-p-text(Payment method)'], 45000); await wait(1500)
  step('form ready')
  // The form redraws as Stripe works out which payment methods to offer, so fill it, check it, and fill it again if needed.
  const plain = (v) => v.replace(/[\s/]/g, '')
  const fill = async (sels, value, ms = 500) => {
    const e = await find(t, sels, ms)
    if (!e) return false
    if (plain(await e.evaluate((x) => x.value)) === plain(value)) return true
    await e.click({ count: 3 }); await t.keyboard.press('Backspace'); await e.type(value, { delay: 15 })
    return plain(await e.evaluate((x) => x.value)) === plain(value)
  }
  let amount, filled = false
  for (let i = 0; i < 6 && !filled; i++) {
    try {
      if (!(await find(t, CARD, 500))) { const c = await find(t, ['[data-testid="card-accordion-item-button"]', '[data-value=card]', '#card-tab', 'input[value=card]', 'button[value=card]', '::-p-text(Card)'], 4000); if (c) await c.click(); await wait(800) }
      const mailBox = await find(t, ['input[name=email]', '#email'], 500)
      const mailOk = !mailBox || await fill(['input[name=email]', '#email'], email)
      const cardOk = await fill(CARD, card, 4000)
      await fill(['input[name=expiry]', 'input[name=cardExpiry]', '#cardExpiry', 'input[autocomplete=cc-exp]'], '1234')
      await fill(['input[name=cvc]', 'input[name=cardCvc]', '#cardCvc', 'input[autocomplete=cc-csc]'], '123')
      await fill(['input[name=billingName]', '#billingName', 'input[autocomplete=ccname]', 'input[autocomplete="billing name"]', 'input[name=name]'], 'Test Buyer')
      await fill(['input[name=postalCode]', '#billingPostalCode', 'input[autocomplete*=postal-code]'], '42101')
      const number = await find(t, CARD, 500)
      if (!number) continue
      await number.frame.evaluate(() => { for (const c of document.querySelectorAll('input[type=checkbox]')) if (c.checked) c.click() }) // no saved-card account, which would ask for a phone number
      amount = await t.evaluate(() => document.body.innerText.match(/\$\d+\.\d\d/)?.[0])
      await wait(1000)
      const still = async (sels, v) => { const e = await find(t, sels, 500); return !!e && plain(await e.evaluate((x) => x.value)) === plain(v) }
      filled = mailOk && cardOk && await still(CARD, card) && (!mailBox || await still(['input[name=email]', '#email'], email))
    } catch { /* redrawn mid-step: go round again */ }
  }
  if (!filled) throw new Error('the card form would not stay filled in')
  step('form filled')
  await wait(500); if (process.env.SHOTS) await t.screenshot({ path: `${out}/stripe-${card.slice(-4)}.png` })
  await (await find(t, ['[data-testid="hosted-payment-submit-button"]', '[data-testid="payment-form-submit-button"]', 'button[type=submit]'])).click()
  if (process.env.SHOTS) for (const k of [4, 12]) { await wait(k * 1000); await t.screenshot({ path: `${out}/after-${k}.png` }).catch(() => undefined); console.log(new URL(t.url()).host, new URL(t.url()).pathname.slice(0, 30)) }
  return amount
}
const CARD = ['#cardNumber', 'input[name=number]', 'input[name=cardNumber]', 'input[autocomplete=cc-number]']

// The $27 plan is only for sale once a free search fits the couple's number, so run one first.
async function fitting(t) {
  await t.goto(`${base}/plan/budget-planner`, { waitUntil: 'load' })
  const fits = () => t.evaluate(async () => (await (await fetch('/api/plan/my-budget')).json()).offer?.state === 'fits')
  if (await t.evaluate(async () => (await (await fetch('/api/plan/my-budget')).json()).offer?.state === 'short') || await fits()) return
  await t.evaluate(async (email) => { await fetch('/api/plan/budget', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ town: 'Springfield', state: 'KY', guests: 100, budget: 9000, categories: ['venues', 'caterers', 'photographers', 'djs'], email }) }) }, mail('fit'))
  await until(fits, 60000, 'a wedding that fits')
}
async function buy(t, tier, cents, email, name) {
  if (tier === 'budget') await fitting(t)
  await t.goto(`${base}/plan/${ROUTE[tier]}?utm_source=meta&utm_content=A4`, { waitUntil: 'load' })
  await t.waitForSelector('.plan .test') // the test banner shows once this buyer's own price has loaded
  await t.waitForFunction(() => { const x = document.querySelector('#main-cta .btn'); return x && !x.disabled && x.textContent.includes('$') })
  const label = await t.$eval('#main-cta .btn', (e) => e.textContent)
  ok(label.includes(`$${cents / 100}`), `${name}: button says ${label}`)
  await t.click('#main-cta .btn')
  const amount = await pay(t, '4242424242424242', email)
  ok(amount === `$${(cents / 100).toFixed(2)}`, `${name}: Stripe shows ${amount}`)
  await until(async () => t.url().includes('/plan/order') && (await t.$eval('h1', (e) => e.textContent)) === (tier === 'website' ? 'Your wedding website is ready' : tier === 'budget' ? 'Your wedding plan is ready' : 'Your files are ready'), 40000, 'files page')
  return new URL(t.url()).searchParams.get('order')
}

async function has(t, tier, name) {
  const want = man.filter((f) => INCLUDES[tier].includes(f.tier))
  await t.waitForSelector('a[href*="/api/plan/download"]')
  const got = await t.evaluate(async () => {
    const r = await (await fetch('/api/plan/files')).json()
    return Promise.all(r.files.map(async (f) => {
      const x = await fetch(f.url)
      const h = await crypto.subtle.digest('SHA-256', await x.arrayBuffer())
      return [f.name, x.status, [...new Uint8Array(h)].map((k) => k.toString(16).padStart(2, '0')).join('')]
    }))
  })
  ok(got.length === want.length && got.every(([k, s, h]) => s === 200 && want.find((w) => w.name === k)?.sha256 === h), `${name}: ${got.length} files, every checksum matches`)
}

// Two lanes at a time: seven browsers at once max out the PC, and pages then time out for no real reason.
let free = 2; const queue = []
async function lane(name, fn) {
  if (!only.includes(name)) return
  if (free) free--; else await new Promise((go) => queue.push(go))
  try { await runLane(name, fn) } finally { const next = queue.shift(); if (next) next(); else free++ }
}
async function runLane(name, fn) {
  const b = await launch() // one window each: Stripe's page does not finish drawing in a background tab
  const [t] = await b.pages()
  await t.setViewport({ width: 1100, height: 900 })
  try {
    // A protected Vercel preview: trade the bypass secret for a cookie, so it never reaches Stripe's page.
    if (process.env.VERCEL_BYPASS) await t.goto(`${base}/plan/cost?x-vercel-protection-bypass=${process.env.VERCEL_BYPASS}&x-vercel-set-bypass-cookie=true`, { waitUntil: 'load' })
    await fn(t)
  } catch (e) {
    ok(false, `lane ${name}: ${e.message.slice(0, 200)}`)
    await t.screenshot({ path: `${out}/fail-${name}.png` }).catch(() => undefined)
  }
  await b.close()
}
// Against a site that can send mail, set TEST_MAIL=delivered@resend.dev so nothing goes to a made-up address.
const [box, host] = (process.env.TEST_MAIL ?? 'buyer@example.com').split('@')
const mail = (k) => `${box}+${k}${Date.now()}@${host}`

const only = process.env.LANES ?? 'ABCDEFGH'
await Promise.all([
  lane('A', async (t) => {
    const m = mail('a')
    await buy(t, 'venue', 900, m, '$9 kit'); await has(t, 'venue', 'kit')
    await t.setViewport({ width: 390, height: 844 }); await wait(300)
    await t.screenshot({ path: `${out}/order-390.png`, fullPage: true })
    await t.setViewport({ width: 1100, height: 900 })
    ok((await t.$eval('main', (e) => e.innerText)).includes('You paid $9 · $18 remaining · $27 total'), 'credit line on the order page')
    await buy(t, 'planner', 4000, m, 'kit to planner'); await has(t, 'planner', 'planner')
    await buy(t, 'complete', 2000, m, 'planner to bundle'); await has(t, 'complete', 'bundle')
    await t.goto(`${base}/plan/venues`, { waitUntil: 'load' }); await wait(800)
    ok((await t.$eval('#main-cta', (e) => e.innerText)).includes('Open my files'), 'owned product says Open my files')
  }),
  lane('B', async (t) => {
    const id = await buy(t, 'complete', 6900, mail('b'), 'bundle direct'); await has(t, 'complete', 'bundle direct')
    const s = (await stripe.checkout.sessions.list({ limit: 20 })).data.find((x) => x.client_reference_id === id)
    await stripe.refunds.create({ payment_intent: s.payment_intent })
    let status = 0
    for (let i = 0; i < 20 && status !== 401; i++) { await wait(1000); status = await t.evaluate(async () => (await fetch('/api/plan/files')).status) }
    ok(status === 401, 'a full refund closes the files')
  }),
  lane('C', async (t) => {
    await t.goto(`${base}/plan/planner`, { waitUntil: 'load' }); await t.waitForFunction(() => { const x = document.querySelector('#main-cta .btn'); return x && !x.disabled })
    await t.click('#main-cta .btn'); await pay(t, '4000000000000002', mail('c'))
    await find(t, ['::-p-text(declined)']); ok(true, 'declined card is explained on the Stripe page')
    await t.goto(`${base}/plan/planner?checkout=canceled`, { waitUntil: 'load' }); await wait(800)
    ok(await t.evaluate(async () => (await (await fetch('/api/plan/me')).json()).tier === null), 'declined card unlocks nothing')
    await buy(t, 'planner', 4900, mail('c'), 'planner direct'); await has(t, 'planner', 'planner direct')
  }),
  lane('D', async (t) => {
    const m = mail('d')
    await buy(t, 'venue', 900, m, '$9 kit again'); await buy(t, 'complete', 6000, m, 'kit to bundle'); await has(t, 'complete', 'bundle by upgrade')
  }),
  // The website, bought outright and then refunded, and bought after the $27 planner. Needs PLAN_WEBSITE_SALES=yes.
  lane('F', async (t) => {
    const id = await buy(t, 'website', 7900, mail('f'), 'website direct'); await has(t, 'website', 'website includes every file'); await t.screenshot({ path: `${out}/order-website.png`, fullPage: true })
    await t.click('#open-plan'); await t.waitForFunction(() => document.body.innerText.includes('Set up your website'), { timeout: 10000 }); ok(true, 'the button opens website set up')
    const slug = await t.evaluate(async () => { const p = (u, b) => fetch(`/api/plan/${u}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json()); await p('site-start', { draft: { a: 'Mia', b: 'Leo' } }); return (await p('site-publish', { on: true })).site.slug })
    const site = () => t.evaluate(async (s) => (await fetch(`/w/${s}`)).status, slug); ok(await site() === 200, 'the site opens for guests')
    const s = (await stripe.checkout.sessions.list({ limit: 30 })).data.find((x) => x.client_reference_id === id); await stripe.refunds.create({ payment_intent: s.payment_intent })
    let status = 0; for (let i = 0; i < 20 && status !== 404; i++) { await wait(1000); status = await site() } ok(status === 404, 'a full refund closes the site')
  }),
  // Bought during the free search, in a town where nobody posts a price for one big thing: the money goes back by itself.
  lane('H', async (t) => {
    const m = mail('h'); await t.setExtraHTTPHeaders({ 'x-real-ip': `lane-h-${Date.now()}` }); await t.goto(`${base}/plan/cost`, { waitUntil: 'load' }); await t.waitForSelector('.plan .test')
    await t.type('#town', 'Nowhere'); await t.select('#state', 'KY'); await t.type('#guests input', '100'); await t.click('#spend .chip'); await t.type('#email', m)
    await t.evaluate((ps) => document.querySelectorAll('.picks label').forEach((l) => ps.includes(l.innerText.trim()) && l.click()), (process.env.THIN ?? 'Officiant,Flowers').split(',')); await t.click('#build')
    await t.waitForFunction(() => document.querySelector('#main-cta button')?.textContent.includes('Build my wedding')); await t.setExtraHTTPHeaders({}); await t.click('#main-cta button')
    ok(await pay(t, '4242424242424242', m) === '$27.00', 'bought during the search: Stripe shows $27.00'); await until(async () => t.url().includes('/plan/order'), 40000, 'order page')
    const id = new URL(t.url()).searchParams.get('order'); let status = ''; for (let i = 0; i < 25 && status !== 'refunded'; i++) { await wait(1000); status = await t.evaluate(async (o) => (await (await fetch(`/api/plan/order?order=${o}`)).json()).status, id) }
    ok(status === 'refunded', `no plan we can price: refunded by itself (${status})`); const s = (await stripe.checkout.sessions.list({ limit: 30, expand: ['data.payment_intent.latest_charge'] })).data.find((x) => x.client_reference_id === id); ok(s?.payment_intent.latest_charge.refunded === true, 'Stripe shows the full refund')
    ok(await t.evaluate(async () => (await fetch('/api/plan/plan')).status) === 401, 'and the plan is closed')
  }),
  lane('G', async (t) => { const m = mail('g'); await buy(t, 'budget', 2700, m, '$27 planner first'); await buy(t, 'website', 5200, m, 'planner to website'); await has(t, 'website', 'website by upgrade') }),
  // Needs a shop that can run free budgets (plan-dev.ts --budget demo).
  lane('E', async (t) => {
    const words = (s = 'main') => t.$eval(s, (e) => e.innerText), press = (x) => t.evaluate((v) => [...document.querySelectorAll('main button, main a')].find((e) => e.textContent.trim().startsWith(v)).click(), x), m = mail('e')
    await t.setExtraHTTPHeaders({ 'x-real-ip': `lane-${Date.now()}` }); await t.goto(`${base}/plan/cost`, { waitUntil: 'load' }); await t.waitForSelector('.plan .test')
    await t.type('#town', 'Springfield'); await t.select('#state', 'KY'); await t.type('#guests input', '100'); await t.click('#spend .chip:last-child'); await t.waitForSelector('#spend input'); await t.type('#spend input', '4000')
    await t.evaluate(() => { const i = document.querySelector('#wdate'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '2027-10-09'); i.dispatchEvent(new Event('input', { bubbles: true })) })
    await t.evaluate(() => [...document.querySelectorAll('.picks input')].slice(1, 4).forEach((c) => c.click())); await t.type('#email', m); await t.click('#build')
    await t.waitForSelector('#estimate', { timeout: 30000 }); const said = await words('#estimate'), total = (await words('.offer')).match(/(?:they come to|closest we found is|got your wedding to) (\$[\d,]+)/)[1]; ok(/Over budget by about\s+\$[\d,]+/.test(said), 'free estimate says how far over budget they are')
    await t.setExtraHTTPHeaders({}); await t.screenshot({ path: `${out}/estimate.png`, fullPage: true })
    await buy(t, 'budget', 2700, m, '$27 planner'); await has(t, 'budget', 'planner includes the kit'); await t.screenshot({ path: `${out}/order-budget.png`, fullPage: true })
    await t.click('#open-plan'); await t.waitForSelector('.tabs'); ok((await words('.bigsum')).startsWith(total), `the plan opens with the same ${total}`)
    await press('Vendors'); await press('Edit details'); await wait(200); const box = await t.evaluateHandle(() => [...document.querySelectorAll('.vedit input')].find((e) => e.labels[0]?.textContent === 'Vendor name')); await box.click({ count: 3 }); await box.type('Renamed Catering')
    await t.waitForFunction(() => document.querySelector('.saved').textContent === 'Saved', { timeout: 10000 }); await t.reload({ waitUntil: 'load' }); await t.waitForSelector('.tabs'); await press('Vendors'); await wait(200); ok((await words()).includes('Renamed Catering'), 'a change survives a reload')
    if (process.env.COOKIE_FILE) (await import('node:fs')).writeFileSync(process.env.COOKIE_FILE, (await t.cookies()).find((c) => c.name === 'hwr_plan').value)
    await t.setViewport({ width: 390, height: 844 }); await buy(t, 'website', 5200, m, 'plan to website'); await t.goto(`${base}/plan/my-plan`, { waitUntil: 'load' }); await t.waitForSelector('.tabs'); await press('Vendors'); await wait(200); ok((await words()).includes('Renamed Catering'), 'the plan carries over after an upgrade')
  }),
])
console.log(`${n} purchase checks, ${bad} failed`)
process.exit(bad ? 1 : 0)
