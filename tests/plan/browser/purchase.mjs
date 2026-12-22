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
const b = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: [`--host-resolver-rules=${block}`] })
let bad = 0
let n = 0
const ok = (v, m) => { n++; console.log(v ? 'ok  ' : 'FAIL', m); if (!v) bad++ }
const ROUTE = { venue: 'venues', planner: 'planner', complete: 'handoff' }
const INCLUDES = { venue: ['venue'], planner: ['venue', 'planner'], complete: ['venue', 'planner', 'complete'] }

async function pay(t, card, email) {
  await t.waitForFunction(() => location.host === 'checkout.stripe.com', { timeout: 20000 })
  await t.waitForSelector('#email, #cardNumber, [data-testid="card-accordion-item-button"]', { timeout: 25000 })
  if (await t.$('#email')) {
    const v = await t.$eval('#email', (e) => e.value)
    if (!v) await t.type('#email', email)
  }
  if (!(await t.$('#cardNumber'))) await t.$eval('[data-testid="card-accordion-item-button"]', (e) => e.click())
  await t.waitForSelector('#cardNumber', { visible: true, timeout: 15000 })
  const amount = await t.evaluate(() => document.body.innerText.match(/\$\d+\.\d\d/)?.[0])
  await t.type('#cardNumber', card)
  await t.type('#cardExpiry', '1234')
  await t.type('#cardCvc', '123')
  if (await t.$('#billingName')) await t.type('#billingName', 'Test Buyer')
  if (await t.$('#billingPostalCode')) await t.type('#billingPostalCode', '42101')
  const link = await t.$('#enableStripePass')
  if (link && (await t.$eval('#enableStripePass', (e) => e.checked))) await t.$eval('#enableStripePass', (e) => e.click())
  await wait(500)
  await t.$eval('[data-testid="hosted-payment-submit-button"]', (e) => e.click())
  return amount
}

async function buy(t, tier, cents, email, name) {
  await t.goto(`${base}/plan/${ROUTE[tier]}?utm_source=meta&utm_content=A4`, { waitUntil: 'load' })
  await t.waitForSelector('#main-cta .btn:not([disabled])')
  const label = await t.$eval('#main-cta .btn', (e) => e.textContent)
  ok(label.includes(`$${cents / 100}`), `${name}: button says ${label}`)
  await t.click('#main-cta .btn')
  const amount = await pay(t, '4242424242424242', email)
  ok(amount === `$${(cents / 100).toFixed(2)}`, `${name}: Stripe shows ${amount}`)
  await t.waitForFunction(() => location.pathname === '/plan/order' && document.querySelector('h1')?.textContent === 'Your files are ready', { timeout: 40000 })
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

async function lane(name, fn) {
  const c = await b.createBrowserContext()
  const t = await c.newPage()
  await t.setViewport({ width: 1100, height: 900 })
  try { await fn(t) } catch (e) {
    ok(false, `lane ${name}: ${e.message.slice(0, 200)}`)
    await t.screenshot({ path: `${out}/fail-${name}.png` }).catch(() => undefined)
  }
}
const mail = (k) => `buyer+${k}${Date.now()}@example.com`

await Promise.all([
  lane('A', async (t) => {
    const m = mail('a')
    await buy(t, 'venue', 900, m, '$9 kit'); await has(t, 'venue', 'kit')
    await t.setViewport({ width: 390, height: 844 }); await wait(300)
    await t.screenshot({ path: `${out}/order-390.png`, fullPage: true })
    await t.setViewport({ width: 1100, height: 900 })
    ok((await t.$eval('main', (e) => e.innerText)).includes('You paid $9 · $40 remaining · $49 total'), 'credit line on the order page')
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
    await t.goto(`${base}/plan/planner`, { waitUntil: 'load' }); await t.waitForSelector('#main-cta .btn:not([disabled])')
    await t.click('#main-cta .btn'); await pay(t, '4000000000000002', mail('c'))
    await t.waitForFunction(() => /declined/i.test(document.body.innerText), { timeout: 20000 }); ok(true, 'declined card is explained on the Stripe page')
    await t.goto(`${base}/plan/planner?checkout=canceled`, { waitUntil: 'load' }); await wait(800)
    ok(await t.evaluate(async () => (await (await fetch('/api/plan/me')).json()).tier === null), 'declined card unlocks nothing')
    await buy(t, 'planner', 4900, mail('c'), 'planner direct'); await has(t, 'planner', 'planner direct')
  }),
  lane('D', async (t) => {
    const m = mail('d')
    await buy(t, 'venue', 900, m, '$9 kit again'); await buy(t, 'complete', 6000, m, 'kit to bundle'); await has(t, 'complete', 'bundle by upgrade')
  }),
])
await b.close()
console.log(`${n} purchase checks, ${bad} failed`)
process.exit(bad ? 1 : 0)
