// The words for the $27 product, in one place: what she gets, and what we can honestly say about her own numbers.
import { usd } from './catalog.js'
import type { Offer } from './build.js'
import type { Pick } from './budget.js'

/** Everything in the $27 plan. The top of the page, the checkout box and the emails all use this list. */
export const GETS: [string, string][] = [
  ['No more hunting. You pick the vendors', 'Real businesses near your town for the things on your list. We suggest a mix that fits your number, or gets as close as local prices allow. Every choice is yours.'],
  ['No chasing prices. They’re all in one place', 'Each vendor’s posted price, phone number and website. You can open the page we found the price on.'],
  ['No giving up what you love most', 'Tell us what matters most to you. It stays in, and we find the savings somewhere else first.'],
  ['No starting over if someone’s booked', 'We line up the next choice wherever we find more than one price. Swap with one tap and the total updates.'],
  ['No bargain hunting. We search again', 'After you buy, we look for vendors who charge less. New ones show up in your plan.'],
  ['No blank emails. Yours are written', 'There’s one for each vendor, with your date, your guest count and your limit. Copy it, paste it, send it.'],
  ['No digging for quotes and due dates', 'Track every quote, deposit and due date in one place. See what 10 more guests would cost.'],
  ['No guessing on tours. Bring our checklist', 'An Excel workbook to compare venues, and two pages to print for your tours.'],
]
const big = (cents: number) => usd(Math.round(cents / 100) * 100)
/** The checking we save her: we list up to five vendors for each thing. Ten minutes each is our own estimate, and the page says so. */
export const legwork = (things: number) => { const vendors = things * 5, h = Math.max(1, Math.floor(vendors / 6)); return { vendors, time: h === 1 ? 'about an hour' : `about ${h} hours` } }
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
  const k = legwork(w.cats.length)
  return { title: ['You’re getting married!', 'Let us do the stressful part.'], text: `Finding vendors. Chasing prices. Making it fit ${w.budget ? big(w.budget) : 'your budget'}. Checking ${k.vendors} vendors yourself could take ${k.time}. We do it in minutes.`, notes: [], cta: 'Build my wedding, $27' }
}
/** What we can say about a finished free search. */
export function say(o: Offer | null): Say {
  if (!o) return { title: ['You’re getting married!', 'Let us do the stressful part.'], text: 'Finding vendors. Chasing prices. Making it all fit your budget. We do that in minutes. Start with a free check of your number.', notes: [], cta: 'Check my budget for free' }
  const missing = o.missing.length ? [`Nobody we found posts a price for ${list(low(o.missing), 'or')}, so that’s not in the total.`] : [], n = o.lines.length
  if (o.state === 'fits') return { title: o.total > o.budget! * 0.95 ? [`We got your wedding to ${big(o.total)}.`, `That’s just under ${big(o.budget!)}.`] : [`Your ${big(o.budget!)} wedding is possible.`, o.missing.length ? 'We built most of it.' : 'We built it.'], text: `We found ${n} vendors near ${o.town} for ${o.guests} guests. At their posted prices, they come to ${big(o.total)}. Keep the ones you like and swap the rest.`, cta: 'Show me my wedding, $27',
    notes: [...missing, ...(o.squeezed.length ? [`To fit your number, we had to use a lower price for ${list(low(o.squeezed))} too.`] : []), o.total > o.budget! * 0.95 ? 'Tax, tips and fees are not in posted prices, so they could put you over.' : `That leaves ${big(o.budget! - o.total)} for ${o.missing.length ? 'that, plus ' : ''}tax, tips and fees, which posted prices leave out.`] }
  if (o.state === 'short') return { title: [`The closest we found is ${big(o.total)}.`, `That’s ${big(o.total - o.budget!)} over your number.`], text: `That’s ${n} vendors near ${o.town} for ${o.guests} guests, at the lowest prices we found. You choose who stays, and your plan helps you work on the gap.`, cta: 'Show me my wedding, $27',
    help: `When you buy, we search again for lower prices. The email we write to each vendor asks what they can do for your budget. We can’t promise it gets to ${big(o.budget!)}.`,
    notes: [...(o.guestsThatFit ? [`About ${o.guestsThatFit} guests would fit your number.`] : []), ...(o.drop.length ? [`Or keep all ${o.guests} guests and take one thing off your list: ${list(low(o.drop), 'or')}.`] : []), ...missing, 'Tax, tips and fees are not in posted prices.'] }
  if (o.state === 'nobudget') return { title: ['What do you hope to spend?', 'We’ll see if it fits.'], text: `We have your vendors near ${o.town}. Add your number and we’ll check if we can build your wedding under it. The check is free.`, notes: missing, cta: 'Check my number, free' }
  return { title: ['We can’t promise you', 'a total yet.'], text: o.asked < 2 ? 'You asked about one thing. Run the free search again with everything you need, and we’ll see if it all fits your number.' : `Too few vendors near ${o.town} post their prices. We won’t sell you a plan we can’t price.`, notes: o.asked < 2 ? [] : missing, cta: 'Run the free search again' }
}
