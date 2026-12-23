// Dialog focus, sticky button, report maths on screen, downloads, storage, privacy, reduced motion.
import puppeteer from 'puppeteer-core'
const [base] = process.argv.slice(2); const wait = (n) => new Promise((r) => setTimeout(r, n))
const b = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--host-resolver-rules=MAP *.google-analytics.com 127.0.0.1, MAP *.googletagmanager.com 127.0.0.1, MAP *.facebook.net 127.0.0.1, MAP *.facebook.com 127.0.0.1'] }); let bad = 0, n = 0
const ok = (v, m) => { n++; if (!v) { bad++; console.log('FAIL', m) } }
const t = await b.newPage(); await t.setViewport({ width: 390, height: 844 }); await t.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
const sent = []; t.on('request', (r) => sent.push([r.url(), r.postData() ?? '']))
const click = (txt, root = 'body') => t.evaluate((x, r) => { const e = [...document.querySelector(r).querySelectorAll('button,a,summary')].find((k) => k.textContent.trim().startsWith(x) && k.getBoundingClientRect().width); if (!e) throw new Error('no ' + x); e.click() }, txt, root)
const text = (s = 'main') => t.$eval(s, (e) => e.innerText)
const go = async (p) => { await t.goto(base + p, { waitUntil: 'load' }); await wait(700) }
await go('/plan/venues?utm_source=meta&utm_medium=paid_social&utm_campaign=hwr_planning&utm_content=A4')
ok(!(await t.$('dialog[open]')), 'no dialog opens by itself')
for (const [p, label] of [['/plan/venues', 'Compare the quotes'], ['/plan/planner', 'See inside'], ['/plan/handoff', 'Preview a helper sheet'], ['/plan/cost', 'See an example']]) {
  await go(p); await t.evaluate((l) => [...document.querySelectorAll('button')].find((e) => e.textContent === l).focus(), label); await t.keyboard.press('Enter'); await wait(200)
  ok(await t.$eval('dialog[open]', (d) => !!document.getElementById(d.getAttribute('aria-labelledby'))?.textContent), `${p} dialog has a title`)
  for (let i = 0; i < 30; i++) await t.keyboard.press('Tab')
  ok(await t.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest('dialog[open]')), `${p} focus stays in the dialog`)
  await t.keyboard.press('Escape'); await wait(150)
  ok(!(await t.$('dialog[open]')), `${p} Escape closes`); ok(await t.evaluate((l) => document.activeElement.textContent === l, label), `${p} focus returns`)
}
await go('/plan/venues'); ok(!(await t.$('.sticky')), 'sticky hidden at top'); await t.evaluate(() => window.scrollTo(0, 2500)); await wait(500); ok(await t.$('.sticky'), 'sticky shows after the main button leaves')
await click('Compare the quotes'); await wait(300); ok(!(await t.$('.sticky')), 'sticky hides behind a dialog'); await t.keyboard.press('Escape')
ok((await text()).includes('$300'), 'venue difference is $300')
await go('/plan/cost'); await t.click('#build'); await wait(200); ok((await text('#intake')).includes('Enter a guest count'), 'empty form explains itself')
let f = await t.$$('#intake input[inputmode]'); await f[0].type('-5'); ok((await text('#intake')).includes('Enter a number from 0'), 'negative refused')
await t.evaluate(() => [...document.querySelectorAll('#intake input[type=checkbox]')].slice(0, 2).forEach((c) => c.click())); await wait(150); await t.click('#build'); await wait(600)
let s = await text(); ok(s.includes('100') && s.includes('$25,000'), 'unknown answers use labeled placeholders'); ok(!/NaN|undefined|Infinity/.test(s), 'no broken numbers')
await click('Show every line'); await wait(150)
const line = async (name, price, per) => { await t.evaluate((x) => [...document.querySelectorAll('.line')].find((l) => l.querySelector('strong')?.textContent === x).querySelector('button').click(), name); await wait(150); if (per) await t.select('.line .edit select', 'per_person'); await (await t.$('.line .edit input')).type(price); await wait(250); await click('Done') ; await wait(100) }
const before = await text(); await line('Catering', '75', true); s = await text(); ok(s !== before && s.includes('$7,500'), '100 guests at $75 is $7,500'); ok(/120 guests\s+\+\$1,500/.test(s), `20 more guests adds $1,500`)
await click('Undo'); await wait(100); await click('Undo'); await wait(150)
const saved = await t.evaluate(() => localStorage.hwr_plan_draft); await t.reload({ waitUntil: 'load' }); await wait(600); ok((await text()).includes('at a glance') && saved, 'report survives a refresh')
await t.evaluate(() => document.querySelector('.block').click()); await wait(300); ok(await t.evaluate(() => document.querySelector('.line.open strong')?.textContent === 'Catering' && !!document.activeElement.closest('.edit')), 'a map block opens its line'); await click('Done'); await wait(100)
const g0 = await t.$eval('.guests .num', (e) => +e.textContent); await t.click('.step button:last-child'); await wait(150); ok(await t.$eval('.guests .num', (e, g) => +e.textContent === g + 10, g0), 'guest button adds ten')
await t.evaluate(() => { const i = document.querySelector('#when'), d = new Date(); d.setDate(d.getDate() + 30); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, d.toLocaleDateString('en-CA')); i.dispatchEvent(new Event('input', { bubbles: true })) }); await wait(200); ok((await text('.tile.date')).includes('30'), 'countdown is 30 days'); await t.reload({ waitUntil: 'load' }); await wait(600); ok((await text('.tile.date')).includes('30'), 'the date survives a refresh')
await click('Email my report'); await wait(200); ok((await text('dialog[open]')).includes('Email is not switched on'), 'email says it is off'); await t.keyboard.press('Escape')
const dl = await t.createCDPSession(); const names = []; dl.on('Browser.downloadWillBegin', (e) => names.push(e.suggestedFilename)); await dl.send('Browser.setDownloadBehavior', { behavior: 'deny', eventsEnabled: true })
await click('Download my report'); await wait(2500); await click('Download the numbers file'); await wait(500); ok(names.includes('Wedding-Budget-Report.pdf') && names.includes('Wedding-Report-Numbers.json'), `downloads: ${names}`)
t.on('dialog', (d) => d.accept()); await click('Clear my report'); await wait(300); ok((await text()).includes('There is no report saved') && !(await t.evaluate(() => localStorage.hwr_plan_draft)), 'clear removes the draft')
await t.evaluate(() => localStorage.setItem('hwr_plan_draft', '{"broken":')); await go('/plan/results'); ok((await text()).includes('There is no report saved'), 'damaged draft is handled')
await go('/plan/access#token=not-a-real-token'); ok(!(await t.evaluate(() => location.href)).includes('token'), 'token leaves the address bar'); ok((await text()).includes('already used or has expired'), 'bad link explained')
const ev = sent.filter(([u]) => u.includes('/event')); ok(ev.length > 5 && ev.every(([, d]) => !/budget|guests"|25000|@/.test(d)), 'events carry no wedding details'); ok(ev.every(([, d]) => d.includes('"utm_content":"A4"')), 'the ad click is remembered')
const leaks = sent.map(([u]) => u).filter((u) => /\b25000\b|guests=|budget=/.test(u)); ok(!leaks.length, `plan details in a URL: ${leaks[0]?.slice(0, 400)}`)
await b.close(); console.log(`${n} behavior checks, ${bad} failed`); process.exit(bad ? 1 : 0)
