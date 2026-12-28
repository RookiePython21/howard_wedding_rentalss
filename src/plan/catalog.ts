// One catalog for the digital planning shop. The server charges from it and every page renders from
// it, so a price can only ever be changed here. Isomorphic: no DOM, no Node imports.
export type Tier = 'venue' | 'budget' | 'planner' | 'complete' | 'website'
export type OwnedTier = Tier | null

export const CURRENCY = 'usd'
export const CATALOG_VERSION = '2026-12-26'

export const TIERS: Record<Tier, {
  rank: number; name: string; short: string; totalCents: number; route: string; summary: string; formats: string[]
}> = {
  venue: {
    rank: 1, name: 'Venue & Budget Kit', short: 'kit', totalCents: 900, route: '/plan/venues',
    summary: 'Compare up to five real venue quotes on the same terms.',
    formats: ['Venue-Kit.xlsx (Excel workbook)', 'Venue-Kit-Example.xlsx (filled example)', 'Tour.pdf (two printable pages)', 'Emails.txt (five messages to copy)', 'Companion-Kit.html (moves your free report into the kit)'],
  },
  budget: {
    rank: 2, name: 'Your Wedding, Built to Your Budget', short: 'my plan', totalCents: 2700, route: '/plan/budget-planner',
    summary: 'We find the vendors, check the prices and do the math. You choose who to book.',
    formats: ['Your own wedding plan page, on any phone or computer', 'A copy you can print or save as a PDF', 'A calendar file with your due dates', 'Everything in the Venue & Budget Kit (Excel workbook, tour sheet and emails)'],
  },
  planner: {
    rank: 3, name: 'Wedding Command Center', short: 'planner', totalCents: 4900, route: '/plan/planner',
    summary: 'Budget, payments, checklist, vendors, guests and the day itself in one workbook.',
    formats: ['Planner.xlsx (blank Excel workbook)', 'Planner-Example.xlsx (filled example)', 'Quickstart.pdf', 'Seating.csv (example import file)', 'Four short captioned walkthroughs (MP4) with transcripts', 'Companion-Planner.html (carries your kit forward, exports seating)', 'The online budget and vendor planner', 'Everything in the Venue & Budget Kit'],
  },
  complete: {
    rank: 4, name: 'Wedding Day Handoff Bundle', short: 'handoff pack', totalCents: 6900, route: '/plan/handoff',
    summary: 'The full planner plus a short, private brief for every helper.',
    formats: ['Planner-Complete.xlsx (planner with the handoff tabs)', 'Planner-Complete-Example.xlsx (filled example)', 'Handoff-Packets.html (makes a PDF for each helper, on your device)', 'Handoff-Forms.pdf (fillable and printable)', 'Everything in the Wedding Command Center'],
  },
  website: {
    rank: 5, name: 'Wedding Website & Guest List', short: 'website', totalCents: 7900, route: '/plan/website',
    summary: 'One link for your guests. One list that fills itself in for you.',
    formats: ['Your own wedding website, hosted for 18 months', 'RSVPs, meals and allergies in one guest list', 'A text invitation for each household, and a QR code to print', 'Final counts for your caterer (print or Excel)', 'The online budget and vendor planner', 'Every workbook and guide in our shop'],
  },
}
/** The website has its own refund window. Everything else uses the shop's promise. */
export const WEBSITE_REFUND = 'Not happy with it? Email us within 30 days of buying and we will refund you.'

export const TIER_ORDER: Tier[] = ['venue', 'budget', 'planner', 'complete', 'website']
export const isTier = (v: unknown): v is Tier => v === 'venue' || v === 'budget' || v === 'planner' || v === 'complete' || v === 'website'

export const highestTier = (tiers: Tier[]): OwnedTier =>
  tiers.reduce<OwnedTier>((best, t) => (!best || TIERS[t].rank > TIERS[best].rank ? t : best), null)

export interface Quote { target: Tier; prior: OwnedTier; paidCents: number; dueCents: number; totalCents: number; owned: boolean }

/** Upgrade charge = target total minus the highest verified tier already owned. Never negative. */
export function quoteFor(target: Tier, prior: OwnedTier): Quote {
  const totalCents = TIERS[target].totalCents
  const paidCents = prior ? TIERS[prior].totalCents : 0
  const owned = !!prior && TIERS[prior].rank >= TIERS[target].rank
  return { target, prior, paidCents, totalCents, dueCents: owned ? 0 : totalCents - paidCents, owned }
}

/** Tiers whose files a buyer of `t` may download (each tier includes the ones below it). */
export const includedTiers = (t: OwnedTier): Tier[] => (t ? TIER_ORDER.filter((x) => TIERS[x].rank <= TIERS[t].rank) : [])
export const nextTier = (t: OwnedTier, forSale: Tier[] = TIER_ORDER): Tier | null => TIER_ORDER.find((x) => forSale.includes(x) && TIERS[x].rank > (t ? TIERS[t].rank : 0)) ?? null

export function usd(cents: number): string {
  const whole = cents % 100 === 0
  return (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })
}

export function creditLine(q: Quote): string {
  return `You paid ${usd(q.paidCents)} · ${usd(q.dueCents)} remaining · ${usd(q.totalCents)} total`
}

/** The online planner comes with every product from "budget" up. */
export const hasPlan = (t: OwnedTier) => !!t && TIERS[t].rank >= TIERS.budget.rank

export function buyLabel(q: Quote): string {
  if (q.owned) return q.target === 'website' ? 'Open our website' : q.target === 'budget' ? 'Open my plan' : 'Open my files'
  if (q.target === 'budget') return `Show me my wedding · ${usd(q.dueCents)}`
  if (q.target === 'website') return q.prior ? `Add our website · ${usd(q.dueCents)}` : `Get our website · ${usd(q.dueCents)}`
  if (q.prior) return q.target === 'complete' ? `Add the handoff pack · ${usd(q.dueCents)}` : `Upgrade for ${usd(q.dueCents)}`
  return `Get the ${TIERS[q.target].short === 'handoff pack' ? 'bundle' : TIERS[q.target].short} · ${usd(q.dueCents)}`
}
