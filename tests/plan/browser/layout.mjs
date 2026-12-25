// node tests/plan/browser/layout.mjs <base> <screenshot folder>   Needs the local shop running.
import puppeteer from 'puppeteer-core'
const [base, out] = process.argv.slice(2)
const b = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--host-resolver-rules=MAP *.google-analytics.com 127.0.0.1, MAP *.googletagmanager.com 127.0.0.1, MAP *.facebook.net 127.0.0.1, MAP *.facebook.com 127.0.0.1'] })
let bad = 0; const ok = (v, m) => { if (!v) { bad++; console.log('FAIL', m) } }
const draft = `(() => { if (location.pathname === '/plan/results') return })()`
const PAGES = ['cost', 'cost?angle=guests&utm_content=A2', 'cost?angle=fees', 'results', 'budget-planner', 'my-plan', 'venues', 'planner', 'handoff', 'order', 'access']
const vit = `window.__v={lcp:0,cls:0};new PerformanceObserver(l=>{for(const e of l.getEntries())__v.lcp=e.startTime}).observe({type:'largest-contentful-paint',buffered:true});new PerformanceObserver(l=>{for(const e of l.getEntries())if(!e.hadRecentInput)__v.cls+=e.value}).observe({type:'layout-shift',buffered:true})`
await Promise.all([[320, 640], [390, 844], [768, 1024], [1440, 900]].map(async ([w, h]) => {
  const ctx = await b.createBrowserContext(); let made = false
  for (const p of PAGES) {
    const t = await ctx.newPage(); await t.setViewport({ width: w, height: h, hasTouch: w < 800 }); await t.evaluateOnNewDocument(vit); const errs = []
    t.on('console', (m) => m.type() === 'error' && !/facebook|google|firebase|net::ERR/i.test(m.text() + m.location().url) && errs.push(m.text().slice(0, 200))); t.on('pageerror', (e) => errs.push(String(e).slice(0, 200)))
    if (p === 'results' && !made) { // make a report the way a person does
      await t.goto(`${base}/plan/cost`, { waitUntil: 'load' }); await t.waitForFunction(() => !document.querySelector('.test') || true); await new Promise((r) => setTimeout(r, 600))
      await t.type('#town', 'Springfield'); await t.select('#state', 'KY'); await t.type('#guests input', '120'); await t.click('fieldset input'); await t.type('#email', `w${w}@example.com`); await t.setExtraHTTPHeaders({ 'x-real-ip': `layout-${w}-${Date.now()}` }); await t.click('#build'); await t.waitForSelector('#buy-budget .btn'); await t.setExtraHTTPHeaders({}); await t.waitForFunction(() => document.querySelector('#intake').innerText.includes('estimate'), { timeout: 20000 }); await new Promise((r) => setTimeout(r, 300)); ok(await t.evaluate(() => [...document.querySelectorAll('#next .btn, .sticky .btn')].some((e) => { const x = e.getBoundingClientRect(); return x.width && x.top >= 0 && x.bottom <= innerHeight })), `${w} the $27 button is in view beside the estimate`); if (out && w !== 320) await t.screenshot({ path: `${out}/${w}-cost-done.png`, fullPage: true }); await t.goto(`${base}/plan/results`, { waitUntil: 'load' }); made = true
    } else await t.goto(`${base}/plan/${p}`, { waitUntil: 'load' })
    await t.waitForSelector('#main-cta .btn, #intake input, .sheet input, .hero .btn', { timeout: 5000 }).catch(() => undefined); await new Promise((r) => setTimeout(r, 900))
    if (w === 390) { const broken = await t.evaluate(async () => { const o = []; for (const i of document.querySelectorAll('.plan img')) { i.loading = 'eager'; await i.decode().catch(() => o.push(i.src)) } return o }); ok(!broken.length, `${p} broken images ${broken}`) }
    const r = await t.evaluate(() => {
      const W = document.documentElement.clientWidth, vis = (e) => { const x = e.getBoundingClientRect(); return x.width && x.height }
      const wide = [...document.querySelectorAll('.plan *')].filter((e) => vis(e) && e.getBoundingClientRect().right > W + 1 && !e.closest('.scroll,nav ul')).map((e) => e.tagName + '.' + e.className).slice(0, 3)
      const small = [...document.querySelectorAll('.plan .btn,.plan .chip,.plan input:not([type=checkbox]):not([type=radio]),.plan select')].filter((e) => vis(e) && e.getBoundingClientRect().height < 47.5).map((e) => e.textContent.slice(0, 30))
      const cta = document.querySelector('#main-cta .btn, #intake input, .sheet input, .hero .btn'); const c = cta?.getBoundingClientRect()
      const noname = [...document.querySelectorAll('.plan button,.plan a,.plan input,.plan select')].filter((e) => vis(e) && !(e.textContent.trim() || e.labels?.length || e.getAttribute('aria-label'))).map((e) => e.outerHTML.slice(0, 120)).join(' ')
      return { scroll: document.documentElement.scrollWidth > W, wide, small, cta: c ? Math.round(c.bottom) : null, h1: document.querySelectorAll('.plan h1').length, noname, v: window.__v, alt: [...document.images].filter((i) => !i.hasAttribute('alt')).length }
    })
    const n = `${w} ${p}`
    ok(!r.scroll && !r.wide.length, `${n} overflows ${r.wide}`); ok(!r.small.length, `${n} small targets ${r.small}`); ok(r.h1 === 1, `${n} has ${r.h1} h1`); ok(!r.noname, `${n} unnamed controls: ${r.noname}`); ok(!r.alt, `${n} image without alt`); ok(!errs.length, `${n} console: ${errs.slice(0, 2).join(' | ')}`)
    ok(r.cta !== null && r.cta <= h, `${n} main action ends at ${r.cta} of ${h}`); ok(r.v.cls <= 0.1, `${n} CLS ${r.v.cls.toFixed(3)}`)
    if (w === 390) console.log(n, `LCP ${Math.round(r.v.lcp)}ms CLS ${r.v.cls.toFixed(3)} CTA ${r.cta}`)
    if (out && w !== 320) await t.screenshot({ path: `${out}/${w}-${p.split('&')[0].replace(/\W/g, '-')}.png`, fullPage: w !== 768 })
    await t.close()
  }
}))
await b.close(); console.log(bad ? `${bad} failed` : 'all layout checks passed'); process.exit(bad ? 1 : 0)
