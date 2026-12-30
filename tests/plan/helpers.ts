import { PGlite } from '@electric-sql/pglite'
import Stripe from 'stripe'
import { config } from '../../server/plan/config.js'
import { migrate, type Db } from '../../server/plan/db.js'
import { handle, type Deps } from '../../server/plan/handlers.js'
import { sha } from '../../server/plan/security.js'
import { buildReportPdf } from '../../src/plan/report.js'

export async function pgliteDb(dir?: string): Promise<Db> {
  const p = new PGlite(dir)
  const db: Db = { query: (t, a) => p.query(t, a as any[]) as any, tx: (fn) => p.transaction((t) => fn({ query: (s, a) => t.query(s, a as any[]) as any })) as any }
  await migrate(db)
  return db
}
const WH = 'whsec_test_secret_for_unit_tests'
const real = new Stripe('sk_test_unit', { apiVersion: '2024-06-20' })

export class FakeStripe {
  sessions = new Map<string, any>(); charge = new Map<string, any>(); byKey = new Map<string, any>(); creates = 0; failNext = false
  webhooks = real.webhooks
  checkout: any = { sessions: {
    create: async (p: any, o: any) => {
      if (this.failNext) { this.failNext = false; throw Object.assign(new Error('timeout'), { type: 'StripeConnectionError' }) }
      const seen = this.byKey.get(o.idempotencyKey)
      if (seen) { if (JSON.stringify(seen.p) !== JSON.stringify(p)) throw new Error('idempotency mismatch'); return seen.s }
      const id = `cs_test_${++this.creates}`
      const s = { id, url: `https://checkout.stripe.com/${id}`, status: 'open', payment_status: 'unpaid', mode: 'payment', currency: 'usd', livemode: false, amount_total: p.line_items[0].price_data.unit_amount, total_details: { amount_tax: 0 }, metadata: p.metadata, client_reference_id: p.client_reference_id, customer_details: null, payment_intent: null, params: p }
      this.sessions.set(id, s); this.byKey.set(o.idempotencyKey, { p, s }); return s
    },
    retrieve: async (id: string) => { const s = this.sessions.get(id); if (!s) throw new Error('missing'); return structuredClone(s) },
    expire: async (id: string) => { const s = this.sessions.get(id); if (s.status !== 'open') throw new Error('not open'); s.status = 'expired'; return s },
  } }
  charges: any = { retrieve: async (id: string) => structuredClone(this.charge.get(id)) }
  refunded: any[] = []; refundError: any = null
  refunds: any = { create: async (p: any, o: any) => { if (this.refundError) throw this.refundError; if (!this.refunded.some((r) => r.key === o.idempotencyKey)) this.refunded.push({ ...p, key: o.idempotencyKey }); return { id: 're_1' } } }
  pay(id: string, email: string, status = 'paid') {
    const s = this.sessions.get(id); const n = id.split('_')[2]
    const ch = { id: `ch_${n}`, amount: s.amount_total, amount_refunded: 0, payment_intent: `pi_${n}`, metadata: { app: 'hwr_plan' }, balance_transaction: { fee: Math.round(s.amount_total * 0.029) + 30 } }
    this.charge.set(ch.id, ch)
    Object.assign(s, { status: 'complete', payment_status: status, customer_details: { email }, payment_intent: { id: `pi_${n}`, latest_charge: ch } })
    return s
  }
  signed(type: string, object: any, id = `evt_${Math.random()}`) {
    const payload = JSON.stringify({ id, object: 'event', type, data: { object } })
    return { payload, header: real.webhooks.generateTestHeaderString({ payload, secret: WH }) }
  }
}

let shared: Promise<Db> | null = null
async function cleanDb() { // one engine per process, emptied between tests
  const db = await (shared ??= pgliteDb())
  await db.query('truncate plan_members, plan_sites, plan_site_slugs, plan_site_photos, plan_households, plan_guests, plan_replies, plan_enrollments, plan_suppressed, plan_customers, plan_consents, plan_sessions, plan_orders, plan_event_receipts, plan_entitlements, plan_files, plan_mail, plan_restore_tokens, plan_events, plan_rate_limits, plan_downloads, plan_town_lists, plan_budgets, plan_ai_spend, plan_leads, plan_ad_spend, plan_marks cascade')
  return db
}
export async function setup(env: Record<string, string> = {}) {
  const pending: Promise<unknown>[] = []; const settled = async () => { while (pending.length) await pending.shift() }
  const db = await cleanDb(); const stripe = new FakeStripe()
  const c = config({ PLAN_STRIPE_SECRET_KEY: 'sk_test_unit', PLAN_STRIPE_WEBHOOK_SECRET: WH, PLAN_SIGNING_SECRET: 'x'.repeat(40), PLAN_ADMIN_TOKEN: 'a'.repeat(30), CRON_SECRET: 'cron-secret', PLAN_CHECKOUT_ENABLED: 'yes', PLAN_ORIGIN: 'https://shop.test', ...env } as any)
  const deps: Deps = { db, stripe: stripe as any, config: c, reportPdf: async (d) => buildReportPdf(d), findVendors: null, background: (p) => { pending.push(p) } }
  for (const t of ['venue', 'planner', 'complete']) await db.query(`insert into plan_files(id,tier,version,sha256,name,label,mime,size,body) values($1,$2,'1','x',$3,$3,'text/plain',3,$4)`, [`f-${t}`, t, `${t}.txt`, new Uint8Array([1, 2, 3])])
  const browser = () => {
    let cookie = ''
    const call = async (method: string, path: string, b?: any, headers: Record<string, string> = {}) => {
      const r = await handle(new Request(`https://shop.test/api/plan/${path}`, { method, headers: { ...(cookie ? { cookie } : {}), 'x-real-ip': `ip-${Math.random()}`, ...headers }, body: b === undefined ? undefined : typeof b === 'string' ? b : JSON.stringify(b) }), deps)
      const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]
      const text = await r.clone().text(); let body: any = text; try { body = JSON.parse(text) } catch { /* html or file */ }
      return { status: r.status, body, headers: r.headers }
    }
    const buy = async (tier: string, expectedCents: number, key = `key-${Math.random().toString(36).slice(2)}-abcdefgh`, extra: any = {}) => call('POST', 'checkout', { tier, expectedCents, idempotencyKey: key, ...extra })
    // Guest pages set their own cookies, so this one keeps them all, like a phone does.
    const jar = new Map<string, string>()
    const visit = async (path: string, b?: any, headers: Record<string, string> = {}) => {
      const r = await handle(new Request(`https://shop.test${b === undefined ? path : `/api/plan/${path}`}`, { method: b === undefined ? 'GET' : 'POST', headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), 'x-real-ip': `ip-${Math.random()}`, ...headers }, body: b === undefined ? undefined : JSON.stringify(b) }), deps)
      const sc = r.headers.get('set-cookie'); if (sc) { const [k, ...v] = sc.split(';')[0].split('='); jar.set(k, v.join('=')) }
      const text = await r.clone().text(); let body: any = text; try { body = JSON.parse(text) } catch { /* html */ }
      return { status: r.status, body, headers: r.headers, text }
    }
    return { call, buy, visit, get cookie() { return cookie } }
  }
  const hook = async (type: string, object: any, id?: string) => { const { payload, header } = stripe.signed(type, object, id); return browser().call('POST', 'webhook', payload, { 'stripe-signature': header }) }
  const complete = async (b: ReturnType<typeof browser>, tier: string, cents: number, email: string, extra: any = {}) => {
    let r = await b.buy(tier, cents, undefined, extra)
    // The plan is only sold after a free search. Tests about something else get an empty one.
    if (r.body?.code === 'search_first') {
      const hash = sha(decodeURIComponent(b.cookie.split('=').slice(1).join('=')))
      await db.query(`insert into plan_customers(id,email) values('cus_seed','seed@x.com') on conflict do nothing`)
      await db.query(`insert into plan_budgets(id,customer_id,session_hash,town,state,guests,categories,status) values($1,'cus_seed',$2,'Testville','KY',100,'["djs"]','sent')`, [`bud_${Math.random().toString(36).slice(2)}`, hash])
      r = await b.buy(tier, cents, undefined, extra)
    }
    if (r.status !== 200) throw new Error(JSON.stringify(r.body))
    const s = stripe.pay(r.body.url.split('/').pop(), email); const w = await hook('checkout.session.completed', s); return { s, w, order: s.client_reference_id as string }
  }
  return { db, stripe, deps, settled, browser, hook, complete }
}
