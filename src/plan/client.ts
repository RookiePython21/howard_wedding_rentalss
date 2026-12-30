// Browser-side helpers: saved draft, attribution, first-party events and API calls.
import { newDraft, parseDraft, type Draft } from './draft'
import type { OwnedTier, Quote, Tier } from './catalog'
import type { Household, SiteContent } from './site'

const read = (s: () => Storage, k: string) => { try { return s().getItem(k) } catch { return null } }
const write = (s: () => Storage, k: string, v: string | null) => { try { if (v === null) s().removeItem(k); else s().setItem(k, v) } catch { /* storage blocked */ } }
const L = () => window.localStorage, S = () => window.sessionStorage

export const loadDraft = (): Draft | null => { try { return parseDraft(JSON.parse(read(L, 'hwr_plan_draft') ?? 'null')) } catch { return null } }
export const saveDraft = (d: Draft) => write(L, 'hwr_plan_draft', JSON.stringify({ ...d, updatedAt: new Date().toISOString() }))
export const clearDraft = () => write(L, 'hwr_plan_draft', null)
export { newDraft }

const KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'angle', 'fbclid', 'campaign_id', 'adset_id', 'ad_id', 'placement']
/** The last paid click counts, for seven days, on this device. */
export function attribution(): Record<string, string> {
  const q = new URLSearchParams(window.location.search), a: Record<string, string> = {}
  for (const k of KEYS) { const v = q.get(k); if (v) a[k] = v.slice(0, 200) }
  const saved = (): { at: number; a: Record<string, string> } | null => { try { return JSON.parse(read(L, 'hwr_plan_click') ?? 'null') } catch { return null } }
  const old = saved()
  if (!a.utm_content && !a.fbclid) return old && Date.now() - old.at < 7 * 864e5 ? old.a : {}
  a.landing = window.location.pathname
  if (old && JSON.stringify(old.a) === JSON.stringify(a)) return a // same click, same clock
  write(L, 'hwr_plan_click', JSON.stringify({ at: Date.now(), a }))
  return a
}
/** On a first visit each request would get a session of its own, and the last cookie back wins. A search could then sit in
 *  one session and the payment in another. So anything that can start a session goes one at a time. A stuck one holds the
 *  rest up for 8 seconds at most. */
let last: Promise<unknown> | null = null
export function inTurn<T>(go: () => Promise<T>, maxWait = 8000): Promise<T> {
  const before = last, mine = before ? Promise.race([before, new Promise((r) => setTimeout(r, maxWait))]).then(go) : go()
  const done: Promise<unknown> = mine.then(() => undefined, () => undefined).then(() => { if (last === done) last = null })
  last = done
  return mine
}
/** Signed proof of the free search on screen. Checkout sends it, so the plan is always built from the search she saw. */
export const keepSearch = (t: string) => write(S, 'hwr_plan_search', t)
export const searchProof = () => read(S, 'hwr_plan_search')
export const prerendering = () => (window as { __PRERENDER__?: boolean }).__PRERENDER__ === true
export type EventName = 'landing_view' | 'report_start' | 'report_complete' | 'report_download' | 'sample_open' | 'offer_view' | 'upgrade_click'
export function track(name: EventName, sku?: Tier, arm?: string) {
  if (prerendering() || (navigator.webdriver && !window.location.port)) return // our own build, and bots
  const body = JSON.stringify({ name, sku, variant: arm ?? activeArm(), route: window.location.pathname, attribution: attribution() })
  void inTurn(() => fetch('/api/plan/event', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body })).catch(() => undefined)
}

export interface SiteView { id: string; slug: string; url: string; rev: number; draft: SiteContent; live: SiteContent | null; published: boolean; locked: boolean; tell: boolean; expires: string; email: string; partner: string | null; households: Household[] }
export interface Me { forSale: Tier[]; tier: OwnedTier; checkoutEnabled: boolean; testMode: boolean; mailEnabled: boolean; budgetsOpen: boolean; refundTerms: string | null; taxEnabled: boolean; supportEmail: string; verifiedEmail: boolean; quotes: Record<Tier, Quote> }
export interface FileRow { id: string; tier: Tier; name: string; label: string; size: number; version: string; url: string }
export interface OrderInfo { order: string; status: string; tier: Tier; prior: OwnedTier; subtotalCents: number; taxCents: number; paidCents: number; purchase: null | { eventId: string; valueCents: number; sku: Tier } }
export class ApiError extends Error { constructor(public status: number, public code: string, message: string, public data: any) { super(message) } } // eslint-disable-line @typescript-eslint/no-explicit-any
export async function api<T>(path: string, body?: unknown): Promise<T> {
  let r: Response
  const go = () => fetch(`/api/plan/${path}`, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  try { r = await (body === undefined ? go() : inTurn(go)) } catch { throw new ApiError(0, 'offline', 'We could not connect. Check your internet and try again.', null) }
  const d = await r.json().catch(() => null)
  if (!r.ok || !d) throw new ApiError(r.status, d?.code ?? 'server', d?.message ?? 'Something went wrong on our side. Please try again.', d)
  return d as T
}
/** The same key is reused until the choice or price changes, so a double click is one order. */
export function checkoutKey(tier: Tier, cents: number, fresh = false): string {
  const k = `hwr_plan_key_${tier}_${cents}`; let v = fresh ? null : read(S, k)
  if (!v) { v = Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, '0')).join(''); write(S, k, v) }
  return v
}
export const hiddenOffer = (t: Tier) => read(S, `hwr_plan_no_${t}`) === '1'
export const hideOffer = (t: Tier) => write(S, `hwr_plan_no_${t}`, '1')

/** Experiments are off. Turn one on by listing it in VITE_PLAN_EXPERIMENTS; run one at a time. */
export const EXPERIMENTS = { upgrade_style: ['inline', 'preview'] } as const
export function variant<K extends keyof typeof EXPERIMENTS>(k: K): (typeof EXPERIMENTS)[K][number] {
  const arms = EXPERIMENTS[k]; if (!String(import.meta.env.VITE_PLAN_EXPERIMENTS ?? '').split(',').includes(k)) return arms[0]
  const saved = read(L, `hwr_plan_x_${k}`); if (saved && (arms as readonly string[]).includes(saved)) return saved as (typeof arms)[number]
  const v = arms[crypto.getRandomValues(new Uint8Array(1))[0] % arms.length]; write(L, `hwr_plan_x_${k}`, v); return v
}
const activeArm = () => (Object.keys(EXPERIMENTS) as (keyof typeof EXPERIMENTS)[]).filter((k) => String(import.meta.env.VITE_PLAN_EXPERIMENTS ?? '').split(',').includes(k)).map((k) => `${k}:${variant(k)}`)[0]
export function download(name: string, data: BlobPart, type: string) { const u = URL.createObjectURL(new Blob([data], { type })); const a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000) }
