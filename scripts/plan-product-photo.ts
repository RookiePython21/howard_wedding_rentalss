// Makes the $27 planner's product pictures from the real planner with the made-up sample couple.
// node --import tsx scripts/plan-product-photo.ts [site]   Nothing is saved or bought: every shop call is answered here.
import { readFileSync, writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { quoteFor, TIER_ORDER } from '../src/plan/catalog.js'
import { samplePlan } from '../src/plan/samplePlan.js'
import { book } from '../src/plan/workspace.js'

const site = process.argv[2] ?? 'https://www.howardweddingrentals.com'
let plan = samplePlan()
// The sample after swapping to the simpler flowers, with two vendors booked, so every tab has something in it.
plan = { ...plan, options: plan.options.map((o) => (o.id === 'f1' ? { ...o, status: 'considering' as const } : o.id === 'f2' ? { ...o, status: 'chosen' as const } : o)) }
for (const id of ['v1', 'p1']) plan = book(plan, id)
const me = { tier: 'budget', checkoutEnabled: true, testMode: false, mailEnabled: true, budgetsOpen: true, refundTerms: '', taxEnabled: false, supportEmail: '', verifiedEmail: true, quotes: Object.fromEntries(TIER_ORDER.map((t) => [t, quoteFor(t, 'budget')])) }

const b = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--host-resolver-rules=MAP *.google-analytics.com 127.0.0.1, MAP *.googletagmanager.com 127.0.0.1, MAP *.facebook.net 127.0.0.1, MAP *.facebook.com 127.0.0.1'] })
async function screen(tab: string, width: number, height: number, scale: number) {
  const t = await b.newPage(); await t.setViewport({ width, height, deviceScaleFactor: scale }); await t.setRequestInterception(true)
  t.on('request', (r) => { const p = new URL(r.url()).pathname; if (!p.startsWith('/api/')) return void r.continue(); void r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(p.endsWith('/me') ? me : p.endsWith('/plan') ? { id: 'sample', rev: 1, plan, waiting: null } : {}) }) })
  await t.goto(`${site}/plan/my-plan#${tab}`, { waitUntil: 'load' }); await t.waitForSelector('.tabs', { timeout: 20000 }); await t.addStyleTag({ content: '*{outline:none!important}::-webkit-scrollbar{display:none}' }); await new Promise((r) => setTimeout(r, 900))
  const s = await t.screenshot({ encoding: 'base64' }); await t.close(); return `data:image/png;base64,${s}`
}
const [laptop, phone] = await Promise.all([screen('overview', 1120, 700, 2), screen('vendors', 390, 800, 2)])
const photo = `data:image/webp;base64,${readFileSync('public/plan/photo/reception.webp').toString('base64')}`
async function compose(w: number, h: number, lap: number, top: number, out: string) {
  const t = await b.newPage(), ph = Math.round(lap * 0.265); await t.setViewport({ width: w, height: h })
  await t.setContent(`<style>*{margin:0;box-sizing:border-box}body{width:${w}px;height:${h}px;overflow:hidden;position:relative;background:#2c1f0e}
  .bg{position:absolute;inset:-30px;background:url(${photo}) center/cover;filter:blur(5px) brightness(.8) saturate(1.05)}.veil{position:absolute;inset:0;background:linear-gradient(180deg,rgba(44,31,14,.1),rgba(44,31,14,.55))}
  .lap{position:absolute;left:${Math.round((w - lap) / 2 - w * 0.03)}px;top:${top}px;width:${lap}px}.lid{background:#17130e;border-radius:22px 22px 0 0;padding:18px 18px 20px;box-shadow:0 40px 70px rgba(0,0,0,.45)}.lid img{display:block;width:100%;border-radius:4px}
  .base{height:26px;margin:0 -48px;background:linear-gradient(#ece6da,#b9ae9b);border-radius:3px 3px 20px 20px;box-shadow:0 30px 40px rgba(0,0,0,.4);position:relative}.base:after{content:'';position:absolute;left:43%;right:43%;top:0;height:9px;border-radius:0 0 9px 9px;background:#a3977f}
  .ph{position:absolute;right:${Math.round(w * 0.035)}px;top:${top + Math.round(lap * 0.2)}px;width:${ph}px;background:#17130e;border-radius:${Math.round(ph * 0.14)}px;padding:${Math.round(ph * 0.036)}px;box-shadow:0 34px 60px rgba(0,0,0,.55),0 0 0 2px #4b4234}.ph img{display:block;width:100%;border-radius:${Math.round(ph * 0.11)}px}</style>
  <div class="bg"></div><div class="veil"></div><div class="lap"><div class="lid"><img src="${laptop}"></div><div class="base"></div></div><div class="ph"><img src="${phone}"></div>`, { waitUntil: 'load' })
  await new Promise((r) => setTimeout(r, 500)); writeFileSync(out, await t.screenshot({ type: out.endsWith('jpg') ? 'jpeg' : 'webp', quality: 86 })); await t.close()
}
await compose(1200, 1200, 1010, 235, 'public/plan/product-planner.jpg')
await compose(1200, 800, 960, 58, 'public/plan/product-planner-wide.webp')
await b.close(); console.log('done')
