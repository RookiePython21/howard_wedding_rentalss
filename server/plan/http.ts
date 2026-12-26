// Shared by every route: replies, reading a request, rate limits and who is asking.
import type { Config } from './config.js'
import type { Db, Q } from './db.js'
import type { StripeLike, Viewer } from './orders.js'
import type { BudgetDeps } from './budgets.js'
import type { parseDraft } from '../../src/plan/draft.js'
import { newToken, readCookie, setCookie, sha } from './security.js'

export interface Deps extends BudgetDeps { background: (work: Promise<unknown>) => void; db: Db; stripe: StripeLike; config: Config; reportPdf: (draft: NonNullable<ReturnType<typeof parseDraft>>) => Promise<Uint8Array> }
export type Ctx = Deps & { req: Request; url: URL }

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', ...headers } })
export const fail = (status: number, code: string, message: string, extra: object = {}) => json({ code, message, ...extra }, status)

export async function body(req: Request, max = 100_000): Promise<Record<string, any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const raw = await req.text()
  if (raw.length > max) throw new RangeError('too large')
  const v = JSON.parse(raw || '{}')
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
}

export async function limited(q: Q, name: string, who: string, max: number, seconds: number): Promise<boolean> {
  const r = await q.query(
    `insert into plan_rate_limits(bucket,count,resets_at) values($1,1,now()+make_interval(secs=>$2))
     on conflict(bucket) do update set count=case when plan_rate_limits.resets_at<now() then 1 else plan_rate_limits.count+1 end,
       resets_at=case when plan_rate_limits.resets_at<now() then now()+make_interval(secs=>$2) else plan_rate_limits.resets_at end returning count`,
    [`${name}:${sha(who)}`, seconds])
  return r.rows[0].count > max
}
export const ip = (req: Request) => (req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? 'local').trim()

export async function viewer(x: Ctx, create: boolean): Promise<{ v: Viewer | null; headers: Record<string, string> }> {
  let token = readCookie(x.req)
  const load = async (h: string) => (await x.db.query(`select s.*, coalesce(m.owner_id, s.customer_id) customer_id, c.email from plan_sessions s left join plan_customers c on c.id=s.customer_id left join plan_members m on m.customer_id=s.customer_id and not exists(select 1 from plan_entitlements e where e.customer_id=s.customer_id and e.status='active') where s.id_hash=$1`, [h])).rows[0]
  let row = token ? await load(sha(token)) : undefined
  if (row) return { v: { hash: row.id_hash, customerId: row.customer_id, email: row.email, attribution: row.attribution }, headers: {} }
  if (!create) return { v: null, headers: {} }
  token = newToken()
  await x.db.query(`insert into plan_sessions(id_hash) values($1)`, [sha(token)])
  row = await load(sha(token))
  return { v: { hash: row!.id_hash, customerId: null, email: null, attribution: {} }, headers: { 'Set-Cookie': setCookie(token, origin(x).startsWith('https:')) } }
}
export const origin = (x: Ctx) => x.config.origin || x.url.origin
