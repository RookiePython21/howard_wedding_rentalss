// The words for the $27 product, in one place: what she gets, and what we can honestly say about her own numbers.
import { usd } from './catalog.js'
import type { Offer } from './build.js'
import type { Pick } from './budget.js'

/** Everything in the $27 plan. The top of the page, the checkout box and the emails all use this list. */
export const GETS: [string, string][] = [
  ['A local vendor for each thing you need', 'Real businesses near your town. We pick one for each thing on your list, to fit your number or get as close as local prices allow.'],
  ['Their price, phone number and website', 'Every price is one the vendor posts online. You can open the page we found it on.'],
  ['What matters most to you stays in', 'Tell us what you won’t give up. We find the savings somewhere else first.'],
  ['Backups, in case one is booked', 'We line up the next choice wherever we find more than one price. Swap with one tap and the total updates.'],
  ['A second search for lower prices', 'After you buy, we search again for vendors who charge less. New ones show up in your plan.'],
  ['An email to each vendor, already written', 'It has your date, your guest count and your limit. Copy it, paste it, send it.'],
  ['A planner for quotes, payments and dates', 'Track every quote, deposit and due date. See what 10 more guests would cost.'],
  ['A venue workbook and tour sheet', 'An Excel workbook to compare venues, and two pages to print for your tours.'],
]
const big = (cents: number) => usd(Math.round(cents / 100) * 100)
export const list = (xs: string[], word = 'and') => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${word} ${xs.at(-1)}`)
const low = (xs: string[]) => xs.map((x) => (x === 'DJ' ? x : x.toLowerCase()))

export interface Say { title: [string, string]; text: string; /** For a total over their number: how the plan helps, and what we cannot promise. */ help?: string; /** Extra facts she should know before she pays. */ notes: string[]; cta: string }
/** Shown with a price: a wedding that fits, or the closest we found with the gap in plain sight. Never one we could not price. */
export const sells = (o: Offer | null | undefined): o is Offer & { state: 'fits' | 'short' } => o?.state === 'fits' || o?.state === 'short'
/** A free search that is still running. She sees the offer right away: most people leave before the search ends. */
export interface Wait { town: string; guests: number; budget: number | null; cats: Pick[] }
/** One thing is not a wedding we can build, and we know that before the search ends. */
export const sellsEarly = (w: Wait | null | undefined): boolean => !!w && w.cats.length > 1
/** Said under the button until we know her total. The server keeps this promise by itself (refundUnbuilt in server/plan/orders.ts). */
export const EARLY = 'We’re still checking prices, so you won’t see your total first, and it may come out over your number. If too few vendors post prices to build your plan, we refund you automatically.'
export function sayWait(w: Wait): Say {
  if (!sellsEarly(w)) return { title: ['We’re checking prices', `near ${w.town}.`], text: 'You asked about one thing. To see a whole wedding built to your number, run the free search again with everything you need.', notes: [], cta: 'Run the free search again' }
  return { title: w.budget ? ['Let’s build your', `${big(w.budget)} wedding.`] : ['Let’s build', 'your wedding.'], text: `We’ll pick your vendors near ${w.town} for ${w.guests} guests, and get as close to your number as local prices allow.`, notes: [], cta: 'Build my wedding, $27' }
}
/** What we can say about a finished free search. */
export function say(o: Offer | null): Say {
  if (!o) return { title: ['Your whole wedding,', 'built to fit your budget.'], text: 'Tell us your town and your number. We’ll check if it works for free.', notes: [], cta: 'Check my budget for free' }
  const missing = o.missing.length ? [`Nobody we found posts a price for ${list(low(o.missing), 'or')}, so that’s not in the total.`] : [], n = o.lines.length
  if (o.state === 'fits') return { title: o.total > o.budget! * 0.95 ? [`We got your wedding to ${big(o.total)}.`, `That’s just under ${big(o.budget!)}.`] : [`Your ${big(o.budget!)} wedding is possible.`, o.missing.length ? 'We built most of it.' : 'We built it.'], text: `We picked ${n} vendors near ${o.town} for ${o.guests} guests. At their posted prices, they come to ${big(o.total)}.`, cta: 'Show me my wedding, $27',
    notes: [...missing, ...(o.squeezed.length ? [`To fit your number, we had to pick a lower price for ${list(low(o.squeezed))} too.`] : []), o.total > o.budget! * 0.95 ? 'Tax, tips and fees are not in posted prices, so they could put you over.' : `That leaves ${big(o.budget! - o.total)} for ${o.missing.length ? 'that, plus ' : ''}tax, tips and fees, which posted prices leave out.`] }
  if (o.state === 'short') return { title: [`The closest we found is ${big(o.total)}.`, `That’s ${big(o.total - o.budget!)} over your number.`], text: `We picked ${n} vendors near ${o.town} for ${o.guests} guests, at the lowest prices we found. Your plan helps you work on the gap.`, cta: 'Show me my wedding, $27',
    help: `When you buy, we search again for lower prices. The email we write to each vendor asks what they can do for your budget. We can’t promise it gets to ${big(o.budget!)}.`,
    notes: [...(o.guestsThatFit ? [`About ${o.guestsThatFit} guests would fit your number.`] : []), ...(o.drop.length ? [`Or keep all ${o.guests} guests and take one thing off your list: ${list(low(o.drop), 'or')}.`] : []), ...missing, 'Tax, tips and fees are not in posted prices.'] }
  if (o.state === 'nobudget') return { title: ['What do you hope to spend?', 'We’ll see if it fits.'], text: `We have your vendors near ${o.town}. Add your number and we’ll check if we can build your wedding under it. The check is free.`, notes: missing, cta: 'Check my number, free' }
  return { title: ['We can’t promise you', 'a total yet.'], text: o.asked < 2 ? 'You asked about one thing. Run the free search again with everything you need, and we’ll see if it all fits your number.' : `Too few vendors near ${o.town} post their prices. We won’t sell you a plan we can’t price.`, notes: o.asked < 2 ? [] : missing, cta: 'Run the free search again' }
}
