// The paid planner, every tab at three sizes. Needs a browser session that owns it (purchase.mjs lane E writes one with COOKIE_FILE).
// node tests/plan/browser/planner.mjs <base> <cookie file> <screenshot folder>
import { readFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
const [base, file, out] = process.argv.slice(2), value = readFileSync(file, 'utf8').trim(), wait = (n) => new Promise((r) => setTimeout(r, n))
const b = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--host-resolver-rules=MAP *.google-analytics.com 127.0.0.1, MAP *.googletagmanager.com 127.0.0.1, MAP *.facebook.net 127.0.0.1, MAP *.facebook.com 127.0.0.1'] })
let n = 0, bad = 0; const ok = (v, m) => { n++; if (!v) { bad++; console.log('FAIL', m) } }
const open = async (w, h, hash = '') => { const c = await b.createBrowserContext(), t = await c.newPage(); await t.setViewport({ width: w, height: h }); await t.setCookie({ name: 'hwr_plan', value, url: base }); t.errs = []; t.on('pageerror', (e) => t.errs.push(String(e))); t.on('dialog', (d) => d.accept()); await t.goto(`${base}/plan/my-plan${hash}`, { waitUntil: 'load' }); await t.waitForSelector('.tabs'); return t }
const words = (t, s = '#panel') => t.$eval(s, (e) => e.innerText), press = (t, x, s = 'main') => t.evaluate((v, r) => { const e = [...document.querySelectorAll(`${r} button, ${r} a`)].find((k) => k.textContent.trim().startsWith(v)); if (!e) throw new Error(`no ${v}`); e.click() }, x, s)
const saved = (t) => t.waitForFunction(() => document.querySelector('.saved').textContent === 'Saved', { timeout: 10000 })
// One pass through the work a couple does.
const t = await open(1440, 900, '#vendors'); await press(t, 'Catering', '#panel'); await wait(100)
const status = async (label, v) => { const s = await t.evaluateHandle((l) => [...document.querySelectorAll('.vendor select')].find((e) => e.labels[0].textContent.includes(l)), label); await s.select(v); await wait(150) }
await status('Renamed Catering', 'booked').catch(() => ok(false, 'could not book Renamed Catering')); await press(t, 'Payments', '.tabs'); await wait(150); ok((await words(t)).includes('Needs a date') && (await t.$eval('.bill h3', (e) => e.textContent)) === 'Renamed Catering', 'booking starts its payment list')
await press(t, 'Mark paid today'); await wait(150); ok((await words(t)).includes('Paid so far\n$1,245'), '100 guests at the $12.45 middle price is $1,245, now paid')
await press(t, 'Overview', '.tabs'); await wait(150); ok(/Committed\s+\$1,245/.test(await words(t)) && /Paid\s+\$1,245/.test(await words(t)), 'overview shows it as committed and paid')
await press(t, 'Ways to save', '.tabs'); await wait(150); await t.$eval('.cats.slim input', (e) => { e.focus(); e.select() }); await t.keyboard.type('90'); await press(t, 'Find a version that fits'); await wait(150); ok(/Left in your budget/.test(await words(t, '.figures.three')), 'a version under $4,000 is found'); await press(t, 'Use this version'); await wait(200); await press(t, 'Overview', '.tabs'); await wait(150); ok(/Left in your budget/.test(await words(t)), 'using it brings the plan under budget')
await press(t, 'Messages', '.tabs'); await wait(150); ok(/October 9, 2027/.test(await t.$eval('#panel textarea', (e) => e.value)), 'the message has their date'); await press(t, 'Timeline', '.tabs'); await wait(150); ok(await t.$eval('.task.done', (e) => e.textContent.includes('Catering')), 'the booked caterer is ticked off')
await saved(t); await t.emulateMediaType('print'); ok(/Our wedding plan/.test(await words(t, '.paper')) && !(await t.$eval('.planner', (e) => e.getBoundingClientRect().height)), 'the paper copy prints on its own'); if (out) await t.pdf({ path: `${out}/plan.pdf`, format: 'Letter' }); ok(!t.errs.length, `errors: ${t.errs}`)
// Two devices, one plan.
const one = await open(1000, 800, '#guests'), two = await open(1000, 800, '#guests'), slide = async (p, v) => { await p.$eval('#panel input[type=range]', (e, x) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, x); e.dispatchEvent(new Event('input', { bubbles: true })) }, v); await wait(150); await press(p, 'Plan for') }
await slide(one, 80); await saved(one); await slide(two, 150); await two.waitForFunction(() => document.querySelector('.planner').innerText.includes('changed on another device')); ok((await two.$eval('.under', (e) => e.textContent)).includes('80 guests'), 'the second device gets the newer copy')
await Promise.all([[320, 640], [390, 844], [1440, 900]].map(async ([w, h]) => {
  const p = await open(w, h)
  for (const tab of ['My wedding', 'Overview', 'Budget', 'Vendors', 'Ways to save', 'Guests', 'Payments', 'Timeline', 'Messages']) {
    await press(p, tab, '.tabs'); await wait(250); if (tab === 'Vendors') { await press(p, 'Edit details'); await wait(200) }
    const r = await p.evaluate(() => { const W = document.documentElement.clientWidth, vis = (e) => { const x = e.getBoundingClientRect(); return x.width && x.height }
      return { scroll: document.documentElement.scrollWidth > W, wide: [...document.querySelectorAll('.planner *')].filter((e) => vis(e) && e.getBoundingClientRect().right > W + 1 && !e.closest('.scroll,.tabs')).map((e) => `${e.tagName}.${e.className}`).slice(0, 3), small: [...document.querySelectorAll('.planner .btn,.planner .chip,.planner input:not([type=checkbox]),.planner select')].filter((e) => vis(e) && e.getBoundingClientRect().height < 47.5).map((e) => e.outerHTML.slice(0, 60)), noname: [...document.querySelectorAll('.planner button,.planner a,.planner input,.planner select,.planner textarea')].filter((e) => vis(e) && !(e.textContent.trim() || e.labels?.length)).map((e) => e.outerHTML.slice(0, 90)), junk: /NaN|undefined|Infinity|null/.test(document.querySelector('#panel').innerText) } })
    ok(!r.scroll && !r.wide.length, `${w} ${tab} overflows ${r.wide}`); ok(!r.small.length, `${w} ${tab} small ${r.small}`); ok(!r.noname.length, `${w} ${tab} unnamed ${r.noname}`); ok(await p.evaluate(() => { const x = document.querySelector('.tabs [aria-selected=true]').getBoundingClientRect(); return x.left >= 0 && x.right <= innerWidth }), `${w} ${tab} tab is out of view`); ok(!r.junk, `${w} ${tab} shows a broken value`)
    if (out && w !== 320) await p.screenshot({ path: `${out}/plan-${w}-${tab.replace(/ /g, '-')}.png`, fullPage: true })
  }
  ok(!p.errs.length, `${w} errors ${p.errs}`)
}))
await b.close(); console.log(`${n} planner checks, ${bad} failed`); process.exit(bad ? 1 : 0)
