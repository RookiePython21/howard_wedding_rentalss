// Pictures of the dashboard. node --import tsx tests/plan/browser/dashboard-shots.mjs <base> <folder> [social]
// "social" makes the example wedding's 4:5, 9:16 and wide pictures. Numbers are made up; say so where you post them.
import puppeteer from 'puppeteer-core'
import { newDraft } from '../../../src/plan/draft.ts'
import { sampleDraft } from '../../../src/plan/sample.ts'
const [base, out, mode] = process.argv.slice(2)
const soon = new Date(Date.now() + 171 * 864e5).toISOString().slice(0, 10)
const sample = sampleDraft(); sample.date = soon
for (const id of ['photography', 'music', 'attire', 'officiant']) sample.categories[id].booked = true
for (const [id, t] of [['decor', 200000], ['dessert', 55000], ['transport', 40000], ['beauty', 40000], ['stationery', 35000], ['misc', 100000]]) sample.categories[id] = { ...sample.categories[id], quoteCents: null, targetCents: t }
const fresh = newDraft({ guests: 100, budgetCents: 25_000_00 })
const partial = newDraft({ guests: 100, budgetCents: 10_000_00 }); partial.mustHaves = ['photography']; partial.categories.photography.quoteCents = 2800_00; partial.categories.catering = { ...partial.categories.catering, quoteCents: 22_00, basis: 'per_person' }
const JOBS = mode === 'social'
  ? [['feed-4x5', sample, 880, 1100, 1080 / 880], ['story-9x16', sample, 760, 1351, 1080 / 760], ['wide', sample, 1440, 900, 1.5]]
  : [['sample', sample], ['fresh', fresh], ['partial', partial]].flatMap(([n, d]) => [[1440, 900], [768, 1024], [390, 844], [320, 640]].map(([w, h]) => [`${n}-${w}`, d, w, h, 1]))
const b = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--host-resolver-rules=MAP *.google-analytics.com 127.0.0.1, MAP *.googletagmanager.com 127.0.0.1, MAP *.facebook.net 127.0.0.1, MAP *.facebook.com 127.0.0.1'] })
await Promise.all(JOBS.map(async ([name, d, w, h, scale]) => {
  const ctx = await b.createBrowserContext(), t = await ctx.newPage(); await t.setViewport({ width: w, height: h, deviceScaleFactor: scale })
  await t.evaluateOnNewDocument((v) => localStorage.setItem('hwr_plan_draft', v), JSON.stringify(d))
  await t.goto(`${base}/plan/results`, { waitUntil: 'load' }); await t.waitForSelector('.block, .start'); await t.evaluate(() => document.fonts.ready); await new Promise((r) => setTimeout(r, 900))
  if (mode === 'social') { await t.addStyleTag({ content: `.plan .test,.plan .dtop .row{display:none}.plan .assume summary{list-style:none}${w < 1000 ? `.plan header nav{display:none}.plan header.top .wrap{justify-content:center}.plan .dtop{justify-content:center}.plan .map{height:${h > 1200 ? 540 : 330}px}.plan .assume summary{text-align:center}` : ''}` }); await t.$eval('.assume summary', (e) => { e.textContent = 'Example wedding with made-up numbers' }); await new Promise((r) => setTimeout(r, 900)) }
  const m = await t.evaluate(() => ({ board: Math.round(document.querySelector('.board').getBoundingClientRect().bottom), blocks: document.querySelectorAll('.block').length, clip: [...document.querySelectorAll('.block span, .tile')].filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => e.className + e.textContent.slice(0, 30)) }))
  console.log(name, `board ends ${m.board} of ${h}, ${m.blocks} blocks`, m.clip.length ? `CLIPPED ${m.clip}` : '')
  await t.screenshot({ path: `${out}/${name}.png` }); if (mode !== 'social') { const H = await t.evaluate(() => document.documentElement.scrollHeight); await t.setViewport({ width: w, height: Math.min(H, w > 700 ? 1900 : 2600) }); await new Promise((r) => setTimeout(r, 900)); await t.screenshot({ path: `${out}/${name}-full.png` }) }
}))
await b.close()
