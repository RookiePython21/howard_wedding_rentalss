// The big picture: what a signup and a buyer cost, and how long a signup takes to buy.
import type { Config } from './config.js'
import type { Db, Row } from './db.js'
import { isAd, isEmail } from './leads.js'

const DAY = 864e5
const ms = (d: unknown) => new Date(d as string).getTime()
const ct = (d: unknown) => new Date(d as string).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
/** Monday of that week, from a YYYY-MM-DD date. */
export const weekOf = (day: string) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10) }
const div = (a: number, b: number) => (b ? a / b : null) // nothing to divide by is "none yet", never 0
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
export const average = (xs: number[]) => div(sum(xs), xs.length)
export const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const plain = (e: string) => { const [u, d] = e.toLowerCase().split('@'); return d === 'gmail.com' ? `${u.split('+')[0].replace(/\./g, '')}@${d}` : `${u.split('+')[0]}@${d}` }
/** Our own test signups and orders never count. */
export const isOurs = (c: Pick<Config, 'replyTo' | 'alertEmail' | 'supportEmail'>) => {
  const mine = new Set([c.replyTo, c.alertEmail, c.supportEmail].filter((e) => e.includes('@')).map((e) => plain(/<([^>]+)>/.exec(e)?.[1] ?? e)))
  return (e: string | null) => !!e && (mine.has(plain(e)) || /@(.*\.)?(resend\.dev|howardweddingrentals\.com)$/i.test(e))
}
const adName = (a: Row | null) => (isAd(a) ? a!.utm_content || 'ad, code missing' : null)
const lastStop = (a: Row | null) => (isEmail(a) ? `Email ${String(a!.utm_content ?? '').replace(/-[ab]$/, '') || '(unknown)'}` : isAd(a) ? `Ad ${adName(a)}` : a && (a.utm_source || a.fbclid) ? `Other link (${a.utm_source ?? 'facebook'})` : 'Came straight to the site')
const WAITS: [string, number][] = [['Same day (under 24 hours)', 1], ['1 to 3 days', 3], ['3 to 7 days', 7], ['7 to 14 days', 14], ['14 to 30 days', 30], ['Over 30 days', Infinity]]

export async function metrics(db: Db, c: Config, now = new Date()) {
  const ours = isOurs(c)
  const leadRows = (await db.query(`select l.*, c.email from plan_leads l join plan_customers c on c.id=l.customer_id order by l.signed_up_at`)).rows
  const orderRows = (await db.query(
    `select o.id, o.customer_id, o.lead_id, o.target, coalesce(o.first_touch,'{}') first_touch, o.attribution, o.subtotal_cents, o.refunded_cents, o.fee_cents, o.paid_at, c.email
     from plan_orders o join plan_customers c on c.id=o.customer_id where o.paid_at is not null and o.livemode=$1 and o.subtotal_cents>0 order by o.paid_at, o.id`, [c.live])).rows
  const spend = (await db.query(`select to_char(day,'YYYY-MM-DD') as day, creative, ad_name, spend_cents, impressions, clicks from plan_ad_spend`)).rows
  const sent = (await db.query(`select customer_id, sent_at from plan_mail where commercial and status='sent' and sent_at is not null`)).rows
  const search = Number((await db.query(`select coalesce(sum(usd),0) s from plan_ai_spend`)).rows[0].s) * 100
  const readAt = (await db.query(`select at from plan_marks where name='ad_spend'`)).rows[0]?.at ?? null

  const oursIds = new Set(leadRows.filter((l) => ours(l.email)).map((l) => l.customer_id))
  const leads = leadRows.filter((l) => !oursIds.has(l.customer_id)), byLead = new Map(leads.map((l) => [l.customer_id, l]))
  // One person may sign up with one address and pay with another. The order's link to the signup joins them.
  const real = orderRows.filter((o) => !ours(o.email) && !oursIds.has(o.lead_id)), leadOf = new Map<string, string>()
  for (const o of real) if (o.lead_id) leadOf.set(o.customer_id, o.lead_id)
  const people = new Map<string, Row[]>()
  for (const o of real) { const k = o.lead_id ?? leadOf.get(o.customer_id) ?? o.customer_id; people.set(k, [...(people.get(k) ?? []), o]) }
  const all = [...people].map(([key, orders]) => {
    const kept = orders.filter((o) => o.refunded_cents < o.subtotal_cents), first = orders[0], lead = byLead.get(key)
    const signed = lead && ms(lead.signed_up_at) <= ms(first.paid_at) ? lead : null
    return { key, first, kept, ad: adName(first.first_touch), lead: signed, wait: signed ? (ms(first.paid_at) - ms(signed.signed_up_at)) / DAY : null,
      net: sum(orders.map((o) => o.subtotal_cents - o.refunded_cents)), fees: sum(orders.map((o) => o.fee_cents ?? 0)), next: orders[1] ? (ms(orders[1].paid_at) - ms(first.paid_at)) / DAY : null,
      emails: signed ? sent.filter((m) => m.customer_id === key && ms(m.sent_at) < ms(first.paid_at)).length : null }
  })
  const buyers = all.filter((p) => p.kept.length) // someone who got all their money back is not a customer
  type P = (typeof buyers)[number]
  const net = (ps: P[]) => sum(ps.map((p) => p.net))
  const adLeads = leads.filter((l) => adName(l.attribution)), adBuyers = buyers.filter((p) => p.ad)
  const cost = sum(spend.map((s) => s.spend_cents)), clicks = sum(spend.map((s) => s.clicks))
  const waits = buyers.flatMap((p) => (p.wait === null ? [] : [p.wait])), nexts = buyers.flatMap((p) => (p.next === null ? [] : [p.next])), emails = buyers.flatMap((p) => (p.emails === null ? [] : [p.emails]))
  const won = new Map(buyers.filter((p) => p.wait !== null).map((p) => [p.key, p.wait!]))
  /** Share who bought within n days, counting only signups that have had n days. */
  const within = (ls: Row[], n: number) => { const old = ls.filter((l) => now.getTime() - ms(l.signed_up_at) >= n * DAY); return { of: old.length, rate: div(old.filter((l) => (won.get(l.customer_id) ?? Infinity) <= n).length, old.length) } }

  const summary = {
    adSpendCents: cost, clicks, searchCostCents: Math.round(search), signups: leads.length, signupsFromAds: adLeads.length, costPerAdSignupCents: div(cost, adLeads.length),
    customers: buyers.length, customersFromAds: adBuyers.length, cacCents: div(cost, adBuyers.length), cacWithSearchCents: div(cost + search, adBuyers.length), blendedCacCents: div(cost, buyers.length),
    salesCents: net(buyers), salesFromAdsCents: net(adBuyers), salesPerCustomerCents: div(net(buyers), buyers.length), salesPerAdCustomerCents: div(net(adBuyers), adBuyers.length), returnOnAdSpend: div(net(adBuyers), cost),
    leftAfterAdsCents: net(buyers) - sum(all.map((p) => p.fees)) - cost - Math.round(search), refundedCustomers: all.length - buyers.length,
    boughtMoreThanOnce: nexts.length, feesMissing: real.filter((o) => o.fee_cents === null).length, spendReadAt: readAt,
  }
  const timing = {
    counted: waits.length, averageDays: average(waits), medianDays: median(waits), fastestDays: waits.length ? Math.min(...waits) : null, slowestDays: waits.length ? Math.max(...waits) : null,
    averageDaysToSecondPurchase: average(nexts), averageSalesEmailsBeforeBuying: average(emails), boughtWithoutSigningUp: buyers.length - waits.length,
    within1: within(leads, 1), within7: within(leads, 7), within30: within(leads, 30), within60: within(leads, 60),
  }
  const spread = WAITS.map(([label, max], i) => { const n = waits.filter((w) => w < max && w >= (i ? WAITS[i - 1][1] : 0)).length; return { label, customers: n, share: div(n, waits.length) } })
  const line = (cents: number, ls: Row[], ps: P[]) => { const l = ls.filter((x) => adName(x.attribution)).length, p = ps.filter((x) => x.ad); return { spendCents: cents, signups: ls.length, signupsFromAds: l, costPerAdSignupCents: div(cents, l), customers: ps.length, customersFromAds: p.length, cacCents: div(cents, p.length), salesCents: net(ps), returnOnAdSpend: div(net(p), cents) } }
  const keys = (xs: string[]) => [...new Set(xs)].sort().reverse()
  // Months count what happened that month. Weeks follow the people who signed up that week, whenever they buy.
  const month = (d: unknown) => ct(d).slice(0, 7), week = (d: unknown) => weekOf(ct(d))
  const months = keys([...spend.map((s) => s.day.slice(0, 7)), ...leads.map((l) => month(l.signed_up_at)), ...buyers.map((p) => month(p.first.paid_at))])
    .map((m) => ({ month: m, ...line(sum(spend.filter((s) => s.day.startsWith(m)).map((s) => s.spend_cents)), leads.filter((l) => month(l.signed_up_at) === m), buyers.filter((p) => month(p.first.paid_at) === m)) }))
  const cohorts = keys([...spend.map((s) => weekOf(s.day)), ...leads.map((l) => week(l.signed_up_at))]).map((w) => {
    const ls = leads.filter((l) => week(l.signed_up_at) === w)
    return { week: w, ...line(sum(spend.filter((s) => weekOf(s.day) === w).map((s) => s.spend_cents)), ls, buyers.filter((p) => p.lead && week(p.lead.signed_up_at) === w)), within7: within(ls, 7), within30: within(ls, 30) }
  })
  const ads = [...new Set([...spend.map((s) => s.creative ?? s.ad_name ?? 'unknown ad'), ...adLeads.map((l) => adName(l.attribution)!), ...adBuyers.map((p) => p.ad!)])].map((ad) => {
    const own = spend.filter((s) => (s.creative ?? s.ad_name ?? 'unknown ad') === ad), ps = adBuyers.filter((p) => p.ad === ad)
    return { ad, name: own.at(-1)?.ad_name ?? '', clicks: sum(own.map((s) => s.clicks)), ...line(sum(own.map((s) => s.spend_cents)), adLeads.filter((l) => adName(l.attribution) === ad), ps), medianDays: median(ps.flatMap((p) => (p.wait === null ? [] : [p.wait]))) }
  }).sort((a, b) => b.spendCents - a.spendCents)
  const stops = [...new Set(buyers.map((p) => lastStop(p.first.attribution)))].map((from) => { const ps = buyers.filter((p) => lastStop(p.first.attribution) === from); return { from, customers: ps.length, foundByAd: ps.filter((p) => p.ad).length, salesCents: net(ps) } }).sort((a, b) => b.customers - a.customers)
  return { summary, timing, spread, months, cohorts, ads, stops }
}
export type Metrics = Awaited<ReturnType<typeof metrics>>

const none = 'none yet'
const usd = (c: number | null) => (c === null ? none : `${c < 0 ? '-' : ''}$${(Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
const days = (n: number | null) => (n === null ? none : n < 1 ? `${(n * 24).toFixed(1)} hours` : `${n.toFixed(1)} days`)
const pct = (n: number | null) => (n === null ? none : `${(n * 100).toFixed(1)}%`)
const due = (w: { of: number; rate: number | null }) => (w.rate === null ? 'too early' : `${pct(w.rate)} of ${w.of}`)
const times = (n: number | null) => (n === null ? none : `${n.toFixed(2)}x`)
type L = Metrics['months'][number]
const cells = (r: Omit<L, 'month'>) => ({ 'Ad spend': usd(r.spendCents), Signups: r.signups, 'From ads': r.signupsFromAds, 'Cost per ad signup': usd(r.costPerAdSignupCents), 'New customers': r.customers, 'Customers from ads': r.customersFromAds, CAC: usd(r.cacCents), Sales: usd(r.salesCents), 'Back per ad $1': times(r.returnOnAdSpend) })
/** Tables for the dashboard, in the order the questions get asked. */
export function metricTables(m: Metrics): [string, Row[]][] {
  const s = m.summary, t = m.timing, row = (what: string, value: string | number, how: string) => ({ Number: what, Value: value, 'How it is counted': how })
  return [
    ['The big picture', [
      row('Average CAC (from ads)', usd(s.cacCents), `${usd(s.adSpendCents)} ad spend / ${s.customersFromAds} customers whose signup or first click came from an ad`),
      row('CAC with vendor search cost', usd(s.cacWithSearchCents), `Adds ${usd(s.searchCostCents)} spent building free budgets`),
      row('Blended CAC', usd(s.blendedCacCents), `Same ad spend / all ${s.customers} customers`),
      row('Average days from signup to sale', days(t.averageDays), `${t.counted} customers who signed up first`),
      row('Median days from signup to sale', days(t.medianDays), 'Half bought faster than this, half slower'),
      row('Cost per ad signup', usd(s.costPerAdSignupCents), `${s.signupsFromAds} of ${s.signups} signups came from ads`),
      row('Sales per customer', usd(s.salesPerCustomerCents), `All their orders, less refunds. From ads: ${usd(s.salesPerAdCustomerCents)}. To make money, this has to beat CAC`),
      row('Back per ad $1', times(s.returnOnAdSpend), `${usd(s.salesFromAdsCents)} sales from ad customers / ad spend`),
      row('Left after ads', usd(s.leftAfterAdsCents), `All sales, less refunds, card fees, ads and vendor search${s.feesMissing ? `. ${s.feesMissing} orders have no fee recorded yet` : ''}`),
      row('Bought more than once', s.boughtMoreThanOnce, `Average wait for the second purchase: ${days(t.averageDaysToSecondPurchase)}`),
      row('Fully refunded', s.refundedCustomers, 'Not counted as customers above'),
    ]],
    ['How long a signup takes to buy', [
      ...m.spread.map((b) => row(b.label, b.customers, b.share === null ? none : `${pct(b.share)} of customers who signed up first`)),
      row('Bought within 1 day', due(t.within1), 'Of signups at least 1 day old'), row('Bought within 7 days', due(t.within7), 'Of signups at least 7 days old'), row('Bought within 30 days', due(t.within30), 'Of signups at least 30 days old'), row('Bought within 60 days', due(t.within60), 'Of signups at least 60 days old'),
      row('Sales emails before buying', t.averageSalesEmailsBeforeBuying === null ? none : t.averageSalesEmailsBeforeBuying.toFixed(1), 'Average per customer who signed up first'), row('Bought without signing up', t.boughtWithoutSigningUp, 'Not in the timing numbers'),
    ]],
    ['By month (what happened that month)', m.months.map(({ month, ...r }) => ({ Month: month, ...cells(r) }))],
    ['By signup week (the people who signed up that week, whenever they buy)', m.cohorts.map(({ week, within7, within30, ...r }) => ({ 'Week of': week, ...cells(r), 'Bought in 7 days': due(within7), 'Bought in 30 days': due(within30) }))],
    ['By ad that found them', m.ads.map(({ ad, name, clicks, medianDays, ...r }) => ({ Ad: ad, Name: name, Clicks: clicks, ...cells(r), 'Median wait': days(medianDays) }))],
    ['Last stop before the first purchase', m.stops.map((x) => ({ 'Came from': x.from, Customers: x.customers, 'First found by an ad': x.foundByAd, Sales: usd(x.salesCents) }))],
  ]
}
