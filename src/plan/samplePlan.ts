// A made-up couple for the offer page. Vendor names and prices are invented and always shown as a sample.
import type { BudgetResult, Vendor } from './budget.js'
import { blankOption, newWorkspace, withSuggested, type Fee, type Option, type Workspace } from './workspace.js'

const fee = (id: Fee['id'], state: Fee['state'], value: number | null = null, pct = false): Fee => ({ id, state, value, pct })
const v = (cat: string, id: string, p: Partial<Option>): Option => ({ ...blankOption(cat), id, basis: 'quoted', ...p })
export function samplePlan(): Workspace {
  const w = newWorkspace({ town: 'Springfield', state: 'KY', guests: 120, budgetCents: 20_000_00, date: '2027-10-09', categories: ['venues', 'caterers', 'photographers', 'djs', 'florists'], today: '2026-12-24' })
  const rank: Record<string, 'must' | 'nice' | 'flexible'> = { photographers: 'must', florists: 'flexible', djs: 'flexible' }
  return withSuggested({ ...w, cats: w.cats.map((c) => ({ ...c, priority: rank[c.id] ?? 'nice' })), options: [
    v('venues', 'v1', { name: 'Sample Barn', status: 'chosen', priceCents: 6500_00, capacity: 150, depositCents: 1500_00, includes: 'Tables and chairs', fees: [fee('setup', 'included'), fee('teardown', 'extra', 400_00)] }),
    v('venues', 'v2', { name: 'Sample Hall', priceCents: 5200_00, capacity: 130, includes: 'Tables only', limits: 'Out by 10 p.m.', fees: [fee('setup', 'unknown'), fee('teardown', 'included')] }),
    v('caterers', 'c1', { name: 'Sample Kitchen', perGuest: true, priceCents: 38_00, includes: 'Buffet, no staff', fees: [fee('delivery', 'extra', 250_00), fee('setup', 'extra', 300_00), fee('service', 'extra', 2200, true), fee('gratuity', 'unknown', null, true)] }),
    v('caterers', 'c2', { name: 'Sample Table', status: 'chosen', perGuest: true, priceCents: 46_00, includes: 'Buffet, staff and plates', depositCents: 1000_00, fees: [fee('delivery', 'included'), fee('setup', 'included'), fee('service', 'included'), fee('gratuity', 'included')] }),
    v('caterers', 'c3', { name: 'Sample Smokehouse', perGuest: true, priceCents: 24_00, minimumCents: 3000_00, basis: 'posted', checkedOn: '2026-12-20', includes: 'Two meats, three sides', fees: [fee('delivery', 'extra', 150_00), fee('setup', 'none'), fee('service', 'none'), fee('gratuity', 'unknown', null, true)] }),
    v('photographers', 'p1', { name: 'Sample Photo', status: 'chosen', priceCents: 3200_00, includes: '8 hours and an album', fees: [fee('delivery', 'included')] }),
    v('photographers', 'p2', { name: 'Sample Studio', priceCents: 2400_00, includes: '6 hours', fees: [fee('delivery', 'unknown')] }),
    v('djs', 'd1', { name: 'Sample Sound', status: 'chosen', priceCents: 1600_00, includes: '6 hours, lights', fees: [fee('delivery', 'included')] }),
    v('djs', 'd2', { name: 'Sample DJ Co.', priceCents: 900_00, basis: 'posted', checkedOn: '2026-12-20', includes: '4 hours', fees: [fee('overtime', 'unknown')] }),
    v('florists', 'f1', { name: 'Sample Blooms', status: 'chosen', priceCents: 3400_00, includes: 'Arch, tables and bouquets', fees: [fee('setup', 'included')] }),
    v('florists', 'f2', { name: 'Sample Stems', priceCents: 1700_00, includes: 'Bouquets and simple tables', limits: 'No arch', fees: [fee('delivery', 'extra', 120_00)] }),
  ] })
}
/** The made-up couple on the $27 page, as a finished free search. The page builds their wedding with the real code. */
export function sampleFound(): BudgetResult {
  const x = (name: string, low: number, covers: string, unit: Vendor['unit'] = 'flat'): Vendor => ({ name, town: 'Springfield', state: 'KY', website: `https://example.com/${name.toLowerCase().replace(/\W+/g, '-')}`, phone: null, price: `${unit === 'flat' ? 'From ' : ''}$${low.toLocaleString('en-US')}${unit === 'flat' ? '' : ' per guest'}`, covers, pricePage: null, low, high: null, unit })
  return { town: 'Springfield', state: 'KY', guests: 100, checkedOn: '2026-12-26', budgetCents: 15_000_00, date: '2027-10-09', rows: [
    { category: 'venues', vendors: [x('Sample Barn', 5200, 'Tables and chairs, all day'), x('Sample Hall', 6800, 'Tables, chairs and linens'), x('Sample Estate', 8000, 'House and garden')] },
    { category: 'caterers', vendors: [x('Sample Smokehouse', 24, 'Two meats and three sides', 'per_guest'), x('Sample Table', 32, 'Buffet with staff', 'per_guest'), x('Sample Kitchen', 44, 'Plated dinner', 'per_guest')] },
    { category: 'photographers', vendors: [x('Sample Studio', 1900, '6 hours'), x('Sample Photo', 2600, '8 hours and an online album'), x('Sample Film Co.', 3400, '10 hours, two photographers')] },
    { category: 'djs', vendors: [x('Sample DJ Co.', 700, '4 hours'), x('Sample Sound', 1100, '5 hours with lights'), x('Sample Party', 1500, '6 hours with a host')] },
    { category: 'florists', vendors: [x('Sample Stems', 800, 'Bouquets and simple tables'), x('Sample Blooms', 1500, 'Bouquets, arch and tables'), x('Sample Garden', 2500, 'Full design')] },
  ] }
}
