// What a new visitor may see and buy: the free budget, the $27 planner and the $79 website, nothing else.
// node tests/plan/browser/launch.mjs <base url>   Needs PLAN_WEBSITE_SALES=yes and PLAN_OLD_PRODUCTS=off. Buys nothing.
import puppeteer from 'puppeteer-core'
const [base] = process.argv.slice(2), wait = (n) => new Promise((r) => setTimeout(r, n))
let n = 0, bad = 0; const ok = (v, m) => { n++; if (!v) { bad++; console.log('FAIL', m) } }
const b = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--host-resolver-rules=MAP *.google-analytics.com 127.0.0.1, MAP *.googletagmanager.com 127.0.0.1, MAP *.facebook.net 127.0.0.1, MAP *.facebook.com 127.0.0.1'] })
const t = await b.newPage(), errs = []; t.on('pageerror', (e) => !/#(418|423|425);/.test(e.message) && errs.push(e.message))
const go = async (p) => { await t.goto(base + p, { waitUntil: 'load' }); await wait(1200) }, text = (s) => t.$eval(s, (e) => e.innerText)
for (const [w, h] of [[390, 844], [1440, 900]]) {
  await t.setViewport({ width: w, height: h })
  for (const p of ['/plan/cost', '/plan/budget-planner', '/plan/website', '/plan/results', '/plan/access']) {
    await go(p); const links = await t.$$eval('a', (a) => a.map((e) => e.getAttribute('href') ?? '')), all = await text('body')
    ok(!links.some((l) => /\/plan\/(venues|planner|handoff)/.test(l)), `${p} ${w}: no link to a retired product`); ok(!/\$(9|49|69)(?![\d,.])/.test(all), `${p} ${w}: no retired price`)
    ok(links.includes('/plan/website'), `${p} ${w}: the website is in the menu`); ok(await t.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${p} ${w}: fits the screen`)
  }
  await go('/plan/website'); ok(await t.$eval('#main-cta .btn', (e) => !e.disabled && e.textContent.includes('$79') && e.getBoundingClientRect().bottom <= innerHeight), `buy button is on the first screen at ${w}`)
  ok(!(await t.$('meta[name=robots][content*=noindex]')), 'the website page may be listed in Google')
  await go('/plan/budget-planner'); ok((await text('.offer')).includes('$27') && !(await text('#main-cta')).includes('$'), 'the plan is $27, after a free check')
}
for (const p of ['venues', 'planner', 'handoff']) { await go(`/plan/${p}?utm_source=x`); ok(new URL(t.url()).pathname === '/plan/budget-planner', `/plan/${p} leads to the $27 planner`) }
const refused = await t.evaluate(() => Promise.all([['venue', 900], ['planner', 4900], ['complete', 6900]].map(([tier, expectedCents]) => fetch('/api/plan/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tier, expectedCents, idempotencyKey: crypto.randomUUID(), returnPath: '/plan/cost', attribution: {} }) }).then((r) => r.status))))
ok(refused.every((s) => s === 410), `retired products cannot be bought (${refused})`); ok(!errs.length, errs.join(' | '))
console.log(`${n} launch checks, ${bad} failed`); await b.close(); process.exit(bad ? 1 : 0)
