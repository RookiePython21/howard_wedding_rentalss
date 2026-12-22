// The rest of the site must still work. node tests/plan/browser/regression.mjs <base> <Seating.csv>
import puppeteer from 'puppeteer-core'
const [base, csv] = process.argv.slice(2)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const block = ['google-analytics.com', 'googletagmanager.com', 'facebook.net', 'facebook.com'].map((h) => `MAP *.${h} 127.0.0.1`).join(', ')
const b = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: [`--host-resolver-rules=${block}`] })
let bad = 0
const ok = (v, m) => { console.log(v ? 'ok  ' : 'FAIL', m); if (!v) bad++ }
const t = await b.newPage(); await t.setViewport({ width: 1280, height: 900 })
let errs = []
t.on('pageerror', (e) => !/#(418|423|425);/.test(String(e)) && errs.push( /* hydration warnings the live site already had on 2026-12-22 */ String(e).slice(0, 160)))
for (const p of ['/', '/shop', '/contact', '/pricing', '/seating-chart-tool', '/blog', '/privacy', '/terms-of-service', '/pews/backyard-wedding']) {
  errs = []; await t.goto(base + p, { waitUntil: 'load' }); await wait(900)
  const r = await t.evaluate(() => ({ h1: document.querySelectorAll('h1').length, len: document.body.innerText.length, wide: document.documentElement.scrollWidth > innerWidth + 1, tools: document.body.innerText.includes('Planning Tools') || !!document.querySelector('a[href="/plan/cost"]') }))
  ok((r.h1 >= 1 || p === '/pricing') && r.len > 300 && !r.wide && !errs.length, `${p} renders (${r.len} characters${errs.length ? `, ${errs[0]}` : ''})`)
  if (p === '/shop') ok(await t.evaluate(() => document.body.innerText.includes('Wedding planning tools')), '/shop has the digital card')
}
await t.goto(base + '/seating-chart-tool', { waitUntil: 'load' }); await wait(1200)
await t.evaluate(() => { for (const x of document.querySelectorAll('button')) if (/start fresh/i.test(x.textContent)) { x.click(); break } }); await wait(500)
const input = await t.$('input[type=file][accept=".xlsx,.xls,.csv"]'); ok(!!input, 'seating tool offers a file upload')
if (input) { await input.uploadFile(csv); await wait(2000); const s = await t.evaluate(() => document.body.innerText); ok(/Ava Adams/.test(s) || /\b5\b[\s\S]{0,40}guests?/i.test(s), 'planner seating file imports'); ok(!/error|could not/i.test(s), 'seating import shows no error') }
await b.close(); process.exit(bad ? 1 : 0)
