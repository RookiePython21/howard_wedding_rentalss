// Lab speed on a slowed-down connection and processor, one page at a time. Field numbers need real visitors.
import puppeteer from 'puppeteer-core'
const [base] = process.argv.slice(2); const b = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--host-resolver-rules=MAP *.google-analytics.com 127.0.0.1, MAP *.googletagmanager.com 127.0.0.1, MAP *.facebook.net 127.0.0.1, MAP *.facebook.com 127.0.0.1'] }); let bad = 0
for (const p of ['/plan/cost', '/plan/venues', '/plan/planner', '/plan/handoff']) {
  const runs = []
  for (let i = 0; i < 3; i++) {
    const c = await b.createBrowserContext(), t = await c.newPage(); await t.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true }); await t.emulateNetworkConditions({ download: 9e6 / 8 * 0.9, upload: 1.5e6 / 8 * 0.9, latency: 165 }); await t.emulateCPUThrottling(4)
    await t.evaluateOnNewDocument(() => { const v = (window.__v = { lcp: 0, el: '', inp: 0 }); new PerformanceObserver((l) => { for (const e of l.getEntries()) { v.lcp = e.startTime; v.el = e.element?.tagName } }).observe({ type: 'largest-contentful-paint', buffered: true }); new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.interactionId) v.inp = Math.max(v.inp, e.duration) }).observe({ type: 'event', durationThreshold: 16, buffered: true }) })
    await t.goto(base + p, { waitUntil: 'networkidle2', timeout: 30000 }); const lcp = await t.evaluate(() => ({ ...window.__v }))
    await t.evaluate(() => { const e = [...document.querySelectorAll('.hero button')].find((x) => x.getAttribute('aria-haspopup')); e.scrollIntoView({ block: 'center' }); e.id = 'probe' }); await t.tap('#probe'); await new Promise((r) => setTimeout(r, 600))
    runs.push([lcp.lcp, await t.evaluate(() => window.__v.inp), lcp.el]); await c.close()
  }
  const mid = (k) => runs.map((r) => r[k]).sort((a, z) => a - z)[1]; const l = Math.round(mid(0)), n = Math.round(mid(1)); if (l > 2500 || n > 200) bad++
  console.log(l > 2500 || n > 200 ? 'SLOW' : 'ok  ', p, `LCP ${l}ms (${runs[1][2]}), slowest tap ${n}ms`)
}
await b.close(); process.exit(bad ? 1 : 0)
