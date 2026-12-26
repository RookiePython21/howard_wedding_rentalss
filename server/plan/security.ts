import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const newId = (prefix: string) => `${prefix}_${randomBytes(16).toString('base64url')}`
export const newToken = () => randomBytes(32).toString('base64url')
export const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex')
export const safeEqual = (a: string, b: string) => { const x = Buffer.from(sha(a)), y = Buffer.from(sha(b)); return timingSafeEqual(x, y) }

export function sign(data: object, secret: string): string {
  if (secret.length < 32) throw new Error('PLAN_SIGNING_SECRET must be at least 32 characters')
  const body = Buffer.from(JSON.stringify(data)).toString('base64url')
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`
}
export function unsign<T extends { exp: number }>(token: string, secret: string, now = Date.now()): T | null {
  const [body, mac] = token.split('.')
  if (!body || !mac || !safeEqual(mac, createHmac('sha256', secret).update(body).digest('base64url'))) return null
  try { const d = JSON.parse(Buffer.from(body, 'base64url').toString()) as T; return d.exp > now ? d : null } catch { return null }
}

export const COOKIE = 'hwr_plan'
export function readCookie(req: Request): string | null {
  const m = (req.headers.get('cookie') ?? '').match(/(?:^|;\s*)hwr_plan=([\w-]{40,50})(?:;|$)/)
  return m ? m[1] : null
}
export const setCookie = (value: string, secure: boolean) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}`

/** Only same-site /plan pages may be used as return targets. */
export const safePath = (v: unknown, fallback: string) =>
  typeof v === 'string' && /^\/plan\/(cost|results|venues|budget-planner|website|my-plan|planner|handoff|order|access)$/.test(v) ? v : fallback
export const cleanEmail = (v: unknown) => {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return e.length <= 200 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/.test(e) ? e : null
}
const ATTR = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'angle', 'landing', 'fbclid', 'campaign_id', 'adset_id', 'ad_id', 'placement'] as const
export function cleanAttribution(v: unknown): Record<string, string> {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  return Object.fromEntries(ATTR.flatMap((k) => (typeof o[k] === 'string' && o[k] ? [[k, (o[k] as string).replace(/[^\w\-./|: ]/g, '').slice(0, 200)]] : [])))
}
