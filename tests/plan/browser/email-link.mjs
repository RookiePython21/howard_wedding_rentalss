// The way a buyer once paid and got a blank plan: free search in one browser, our email's link opened in another, then buy.
// node tests/plan/browser/email-link.mjs <base url> <mail folder>   Needs plan-dev.ts --budget demo --mail <mail folder>. Pays nothing.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import puppeteer from 'puppeteer-core'
const [base, mail] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms)); let bad = 0, n = 0
const ok = (c, m) => { n++; if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', m) }
const b = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'] })
const page = async () => { const t = await (await b.createBrowserContext()).newPage(); await t.setViewport({ width: 390, height: 844 }); return t }
const text = (t, s = 'body') => t.$eval(s, (e) => e.innerText), call = (t, p, body) => t.evaluate((u, d) => fetch(`/api/plan/${u}`, d ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) } : {}).then(async (r) => ({ status: r.status, body: await r.json() })), p, body)
const has = new Set(readdirSync(mail)), a = await page(); await a.goto(`${base}/plan/cost`, { waitUntil: 'load' }); await wait(500)
await call(a, 'budget', { town: 'Springfield', state: 'KY', guests: 100, budget: 9000, categories: ['venues', 'caterers', 'photographers', 'djs'], email: 'link@example.com' })
let link; for (let i = 0; i < 60 && !link; i++) { await wait(300); for (const f of readdirSync(mail)) if (f.endsWith('.txt') && !has.has(f)) link ??= /\/plan\/budget-planner#b=\S+/.exec(readFileSync(join(mail, f), 'utf8'))?.[0] }
ok(!!link, 'the free budget email has a link')
for (let i = 1; i <= 3; i++) {
  const t = await page(), sent = []; t.on('request', (r) => r.method() === 'POST' && r.url().includes('/api/plan/checkout') && sent.push(JSON.parse(r.postData())))
  await t.goto(base + link.replace('/plan/budget-planner', '/plan/budget-planner?utm_source=hwr&utm_medium=email&utm_content=t2-a'), { waitUntil: 'load' })
  await t.waitForFunction(() => /Your \$9,000 wedding is possible/.test(document.querySelector('.offer')?.innerText ?? ''), { timeout: 12000 }); const total = /they come to (\$[\d,]+)/.exec(await text(t, '.offer'))[1]; await wait(500)
  const mine = await call(t, 'my-budget'); ok(mine.body.offer?.town === 'Springfield', `visit ${i}: the search on her screen belongs to this browser`)
  const answer = t.waitForResponse((r) => r.url().includes('/api/plan/checkout'), { timeout: 15000 }); await t.click('#main-cta button'); ok((await answer).status() === 200, `visit ${i}: checkout opens`); ok(typeof sent[0]?.search === 'string', `visit ${i}: checkout names the search`)
  await wait(500); const u = await t.browserContext().newPage(); await u.setViewport({ width: 390, height: 844 }); await u.goto(`${base}/plan/cost`, { waitUntil: 'load' }); await u.evaluate((x) => fetch(`/api/local-grant?email=link${x}@example.com`).then((r) => r.text()), i)
  await u.goto(`${base}/plan/my-plan#wedding`, { waitUntil: 'load' }); await wait(1500); const s = await text(u); ok(s.includes(total) && (await u.$$('.things > *')).length === 4, `visit ${i}: the plan opens with 4 vendors and the total she saw (${total})`)
}
const c = await page(); await c.goto(`${base}/plan/budget-planner`, { waitUntil: 'load' }); await wait(500); const r = await call(c, 'checkout', { tier: 'budget', expectedCents: 2700, idempotencyKey: 'x'.repeat(20) }); ok(r.status === 409 && r.body.code === 'search_first', 'no search, no checkout')
console.log(`${n} email link checks, ${bad} failed`); await b.close(); process.exit(bad ? 1 : 0)
