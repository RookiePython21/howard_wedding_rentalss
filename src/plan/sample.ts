// One fictional wedding used by every preview, sample file and test, so all the numbers reconcile.
import { newDraft, type Draft } from './draft.js'
import type { CategoryId } from './engine.js'

export const SAMPLE = {
  guests: 120, budgetCents: 25_000_00, forecastCents: 26_200_00, gapCents: 1_200_00,
  rsvp: { yes: 96, no: 6, pending: 18 },
  plateCents: 75_00,
  venueA: { baseCents: 4_000_00, extras: [['120 chairs at $4', 480_00], ['Setup', 620_00], ['Cleaning', 300_00]] as [string, number][], totalCents: 5_400_00 },
  venueB: { totalCents: 5_100_00, depositCents: 1_000_00, remainingCents: 4_100_00 },
}
export const SAMPLE_COSTS: Partial<Record<CategoryId, number>> = {
  venue: 5_100_00, catering: 9_000_00, beverages: 1_800_00, decor: 2_000_00, photography: 2_800_00, music: 1_000_00,
  attire: 1_500_00, beauty: 400_00, stationery: 350_00, dessert: 550_00, transport: 400_00, officiant: 300_00, misc: 1_000_00,
}
export function sampleDraft(guests = SAMPLE.guests): Draft {
  const d = newDraft({ guests, budgetCents: SAMPLE.budgetCents })
  for (const id of Object.keys(d.categories) as CategoryId[]) {
    const cost = SAMPLE_COSTS[id]
    d.categories[id] = { ...d.categories[id], skip: cost === undefined, quoteCents: cost ?? null }
  }
  d.categories.catering = { ...d.categories.catering, quoteCents: SAMPLE.plateCents, basis: 'per_person' }
  d.categories.venue.booked = true
  d.mustHaves = ['photography', 'catering']
  d.fees = { chairs: 'included', setup: 'included', teardown: 'included', minimum: 'unknown', overtime: 'unknown', service: 'unknown', rain: 'unknown' }
  return d
}
