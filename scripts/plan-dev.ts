// Local copy of the shop: the built site plus /api/plan on an in-memory database. Test keys only.
// node --env-file=<env> --import tsx scripts/plan-dev.ts --files <private dist folder> [--port 4310] [--dist dist]
// --budget demo uses made-up vendors. --budget live searches for real and spends money (PLAN_ANTHROPIC_API_KEY,
// PLAN_BUDGET_DAILY_USD). Either way no email leaves: each one is written to the --mail folder.
import { mkdirSync, writeFileSync } from 'node:fs'
import { localFinder, tregLookup } from '../server/plan/localsearch.js'
import { vendorFinder } from '../server/plan/vendors.js'
import type { Pick, Vendor } from '../src/plan/budget.js'
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { PGlite } from '@electric-sql/pglite'
import Stripe from 'stripe'
import { config } from '../server/plan/config.js'
import { migrate, type Db } from '../server/plan/db.js'
import { handle } from '../server/plan/handlers.js'
import { viewer } from '../server/plan/http.js'
import { grantWebsite } from './plan-grant.js'
import { buildReportPdf } from '../src/plan/report.js'

const arg = (n: string, d = '') => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d }
const port = Number(arg('port', '4310')), dist = resolve(arg('dist', 'dist')), files = arg('files')
const env = process.env, budget = arg('budget'), mailDir = arg('mail', 'node_modules/.plan-mail')
const c = config({ PLAN_SIGNING_SECRET: 'local-only-'.repeat(4), PLAN_ADMIN_TOKEN: 'local-admin-token-0123456789', CRON_SECRET: 'local-cron', PLAN_CHECKOUT_ENABLED: 'yes', PLAN_WEBSITE_SALES: arg('website', 'yes'), PLAN_OLD_PRODUCTS: arg('old', 'on'), PLAN_ORIGIN: `http://localhost:${port}`, PLAN_STRIPE_SECRET_KEY: env.STRIPE_TEST_SECRET_KEY, PLAN_STRIPE_WEBHOOK_SECRET: env.PLAN_STRIPE_WEBHOOK_SECRET,
  ...(budget ? { PLAN_RESEND_API_KEY: 'local', PLAN_MAIL_FROM: 'local@localhost', PLAN_BUDGET_DAILY_USD: budget === 'live' ? env.PLAN_BUDGET_DAILY_USD : '1000' } : {}) } as NodeJS.ProcessEnv)
if (!/^(sk|rk)_test_/.test(c.stripeKey)) throw new Error('Local testing needs a Stripe test key.')
const p = new PGlite()
const db: Db = { query: (t, a) => p.query(t, a as never[]) as never, tx: (fn) => p.transaction((t) => fn({ query: (s, a) => t.query(s, a as never[]) as never })) as never }
await migrate(db)
if (files) for (const f of JSON.parse(readFileSync(join(files, 'manifest.json'), 'utf8'))) await db.query('insert into plan_files(id,tier,version,sha256,name,label,mime,size,sort,body) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [f.id, f.tier, f.version, f.sha256, f.name, f.label, f.mime, f.size, f.sort, new Uint8Array(readFileSync(join(files, f.name)))])
if (budget) {
  const real = globalThis.fetch; mkdirSync(mailDir, { recursive: true }); let n = 0
  globalThis.fetch = (async (u: Parameters<typeof fetch>[0], i?: RequestInit) => {
    if (!String(u).startsWith('https://api.resend.com/')) return real(u, i)
    const m = JSON.parse(String(i?.body)); writeFileSync(join(mailDir, `${++n}.html`), m.html); writeFileSync(join(mailDir, `${n}.txt`), m.text)
    console.log(`mail ${n}: ${m.subject} (${Buffer.byteLength(m.html)} bytes)`); return new Response('{}')
  }) as typeof fetch
}
const demo = JSON.parse(readFileSync('tests/plan/vendors.fixture.json', 'utf8')) as Partial<Record<Pick, Vendor[]>>
const findVendors = budget === 'live' ? (env.PLAN_TREG_TOKEN ? localFinder(env.PLAN_ANTHROPIC_API_KEY ?? '', tregLookup(env.PLAN_TREG_TOKEN)) : vendorFinder(env.PLAN_ANTHROPIC_API_KEY ?? '')) : budget === 'demo' ? async ({ category }: { category: Pick }) => { await new Promise((r) => setTimeout(r, 1500)); return demo[category] ?? [] } : null
const deps = { findVendors, background: (w: Promise<unknown>) => void w.catch(console.error), db, config: c, stripe: new Stripe(c.stripeKey, { apiVersion: '2024-06-20' as const, maxNetworkRetries: 2 }), reportPdf: async (d: Parameters<typeof buildReportPdf>[0]) => buildReportPdf(d) }
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.json': 'application/json', '.xml': 'application/xml', '.woff2': 'font/woff2' }
createServer(async (q, s) => {
  const url = new URL(q.url ?? '/', `http://localhost:${port}`)
  if (url.pathname.startsWith('/api/plan/') || url.pathname.startsWith('/w/')) {
    const chunks: Buffer[] = []; for await (const k of q) chunks.push(k as Buffer)
    const r = await handle(new Request(url, { method: q.method, headers: q.headers as Record<string, string>, body: chunks.length ? Buffer.concat(chunks) : undefined }), deps)
    if (r.status >= 400) console.log(q.method, url.pathname, r.status)
    s.writeHead(r.status, Object.fromEntries(r.headers)); s.end(Buffer.from(await r.arrayBuffer())); return
  }
  // Test pages only: opens the website for the browser that just visited, without paying.
  if (url.pathname === '/api/local-grant') { const h = (await viewer({ ...deps, url, req: new Request(url, { headers: q.headers as Record<string, string> }) }, false)).v!.hash; s.writeHead(200); s.end(await db.tx((t) => grantWebsite(t, url.searchParams.get('email')!, h))); return }
  if (url.pathname.startsWith('/api/')) { s.writeHead(404); s.end(); return }
  const base = join(dist, decodeURIComponent(url.pathname)); if (!base.startsWith(dist)) { s.writeHead(400); s.end(); return }
  const f = [base, `${base}.html`, join(base, 'index.html'), join(dist, 'index.html')].find((x) => existsSync(x) && statSync(x).isFile())!
  const type = MIME[extname(f)] ?? 'application/octet-stream', text = /text|json|xml|svg/.test(type); const b = readFileSync(f)
  s.writeHead(200, { 'Content-Type': type, ...(text ? { 'Content-Encoding': 'gzip' } : {}) }); s.end(text ? gzipSync(b) : b)
}).listen(port, () => console.log(`ready on http://localhost:${port}, files loaded: ${!!files}, webhook secret: ${!!c.webhookSecret}`))
