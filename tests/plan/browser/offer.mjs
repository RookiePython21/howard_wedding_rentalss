// The $27 page and the free check, at phone and desktop sizes. Everything she gets, and the button, must show without scrolling.
// node tests/plan/browser/offer.mjs <base url> [picture folder]   Needs plan-dev.ts --budget demo. Buys nothing.
import puppeteer from 'puppeteer-core'
const [base, out] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms)); let bad = 0
const ok = (c, m) => { if (!c) { bad++; console.log('FAIL', m) } else console.log('ok  ', m) }
const b = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'] })
const page = async (w, h) => { const c = await b.createBrowserContext(), t = await c.newPage(); await t.setViewport({ width: w, height: h }); t.on('pageerror', (e) => ok(false, `script error ${String(e).slice(0, 160)}`)); t.on('dialog', (d) => d.accept()); return t }
const shot = (t, n, full = true) => out && t.screenshot({ path: `${out}/${n}.png`, fullPage: full }), text = (t, s = 'body') => t.$eval(s, (e) => e.innerText)
const go = async (t, p) => { await t.goto(base + p, { waitUntil: 'load' }); await wait(700) }
const press = (t, label, inside = 'body') => t.evaluate((l, i) => { const n = [...document.querySelector(i).querySelectorAll('button,a,summary')].find((e) => e.innerText.trim().startsWith(l)); if (!n) throw new Error(`no ${l}`); n.click() }, label, inside)
/** Lowest edge of the list and the button, against the height of the screen. */
const fold = (t) => t.evaluate(() => ({ gets: document.querySelectorAll('.offer .intro .gets li').length, low: Math.round(Math.max(...[...document.querySelectorAll('.offer .intro .gets li, #main-cta .btn')].map((e) => e.getBoundingClientRect().bottom + scrollY))), h: innerHeight, wide: document.documentElement.scrollWidth > innerWidth }))
const type = async (t, sel, v) => { await t.$eval(sel, (e) => { e.focus(); e.select?.() }); await t.keyboard.type(String(v)) }
const ask = async (t, money, picks = ['Venue', 'Catering', 'Photographer', 'DJ']) => {
  await go(t, '/plan/cost'); await type(t, '#town', 'Springfield'); await t.select('#state', 'KY'); await type(t, '#guests input', 100); if (money) await type(t, '.duo input', money)
  await t.evaluate((ps) => document.querySelectorAll('.picks label').forEach((l) => ps.includes(l.innerText.trim()) && l.click()), picks); await type(t, '#email', `b${Math.random().toString(36).slice(2, 8)}@example.com`); await press(t, 'Email me my budget', '#intake')
  await t.waitForSelector('.after', { timeout: 8000 })
}
const done = (t) => t.waitForSelector('#estimate', { timeout: 25000 }).then(() => wait(400))

const landing = async () => { for (const [n, w, h] of [['phone', 390, 844], ['small', 375, 667], ['desk', 1440, 900], ['tiny', 320, 640]]) {
  const t = await page(w, h); await go(t, '/plan/budget-planner'); const f = await fold(t); console.log(n, JSON.stringify(f)); await shot(t, `landing-${n}-fold`, false); if (n !== 'tiny') await shot(t, `landing-${n}`)
  ok(f.gets === 8, `${n}: lists all 8 things`); ok(!f.wide, `${n}: no sideways scroll`); if (n === 'phone' || n === 'desk') ok(f.low <= f.h - (n === 'phone' ? 90 : 0), `${n}: list and button above the fold (${f.low} of ${f.h})`)
  ok(!(await text(t, '#main-cta')).includes('Show me my wedding'), `${n}: no pay button before a check`)
  if (n === 'phone') { const was = await text(t, '#see .bigsum'); await press(t, 'Swap', '#see'); await wait(150); ok(was !== (await text(t, '#see .bigsum')), 'the example updates on a swap'); await press(t, 'Get the email', '#see'); await wait(100); ok((await t.$eval('#see textarea', (e) => e.value)).includes('October 9, 2027'), 'the example email has the date') } } }
const fits = async () => { const t = await page(390, 844); await ask(t, 9000); await wait(300); await shot(t, 'wait-phone'); ok(!(await text(t)).includes('Show me my wedding'), 'nothing to buy while we search'); await press(t, 'Photographer', '.wishes'); await done(t)
  const f = await fold(t), s = await text(t, '.offer'); console.log('fits', JSON.stringify(f)); await shot(t, 'fits-phone-fold', false); await shot(t, 'fits-phone'); ok(s.includes('Your $9,000 wedding is possible'), 'headline has her number'); ok(f.gets === 8 && f.low <= f.h - 90, 'her result: list and button above the fold'); ok(/Photographer\s*You kept this/.test(s), 'what she kept is marked'); ok((await text(t, '#main-cta')).includes('$27'), 'the pay button is there')
  const total = s.match(/they come to (\$[\d,]+)/)[1]; await go(t, '/plan/budget-planner'); ok((await text(t, '.offer')).includes(total), 'same total on the $27 page')
  await t.evaluate(() => fetch('/api/local-grant?email=own@example.com').then((r) => r.text())); await go(t, '/plan/my-plan'); await t.waitForSelector('.things'); ok((await text(t, '.bigsum')).startsWith(total), 'the plan opens with that total'); await shot(t, 'mine-phone')
  await press(t, 'Get the email', '.things'); await wait(150); await shot(t, 'mine-email'); await type(t, '.quote input', 4321); await press(t, 'Use this price', '.quote'); await wait(150); ok((await text(t, '.things')).includes('$4,321'), 'her quote goes into the plan'); await wait(1300); await t.reload({ waitUntil: 'load' }); await t.waitForSelector('.things'); ok((await text(t, '.things')).includes('$4,321'), 'and it is saved')
  await t.setViewport({ width: 1440, height: 900 }); await wait(200); await shot(t, 'mine-desk'); ok(!(await fold(t)).wide, 'plan: no sideways scroll') }
const short = async () => { const t = await page(390, 844); await ask(t, 2500); await done(t); await shot(t, 'short-phone'); ok((await text(t, '.offer')).includes('doesn’t fit yet'), 'says when it does not fit'); ok(!(await text(t)).includes('Show me my wedding'), 'and sells nothing'); await type(t, '#wishes input', 12000); await press(t, 'Check again', '#wishes'); await wait(900); ok((await text(t, '.offer')).includes('Your $12,000 wedding is possible'), 'a new number is checked at once') }
const none = async () => { const t = await page(1440, 900); await ask(t, 0); await done(t); await shot(t, 'nobudget-desk'); ok((await text(t, '.offer')).includes('What do you hope to spend?'), 'asks for the number when there is none'); await type(t, '#wishes input', 11000); await press(t, 'Check my number', '#wishes'); await wait(900); await shot(t, 'fits-desk', false); ok((await text(t, '.offer')).includes('Your $11,000 wedding is possible'), 'then builds to it') }
for (const r of await Promise.allSettled([landing(), fits(), short(), none()])) if (r.status === 'rejected') ok(false, String(r.reason).slice(0, 300))
await b.close(); console.log(bad ? `${bad} failed` : 'all good'); process.exit(bad ? 1 : 0)
