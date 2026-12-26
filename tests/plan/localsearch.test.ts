import test from 'node:test'
import assert from 'node:assert/strict'
import { digest, prove, usable } from '../../server/plan/localsearch.js'
import { withBackup, type FindVendors } from '../../server/plan/vendors.js'

const text = 'Ann Lee Photography, Bardstown KY. Weddings from $1,500 for six hours. Full day $2,800. We travel anywhere in Kentucky.'
const site = { name: 'Ann Lee', text, miles: 12 as number | null, website: 'https://annlee.com/', pages: { 'https://annlee.com/pricing': text } }
const row = { id: 1, business: 'Ann Lee Photography', based_in: 'Bardstown, KY', miles_away: 15, serves_quote: null, fits: true, price: 'From $1,500', low: 1500, high: 2800, unit: 'total' as const, covers: 'Six hours', quote: 'Weddings from $1,500 for six hours', page: 'https://annlee.com/pricing' }

test('a price that is on the page is kept', () => {
  const x = prove(site, row, true)
  assert.deepEqual([x.fits, x.price, x.low, x.high, x.page], [true, 'From $1,500', 1500, 2800, 'https://annlee.com/pricing'])
})
test('an amount that is not on the page is dropped, the vendor stays', () => {
  for (const bad of [{ low: 1400 }, { price: 'From $1,400' }, { high: 9000 }]) { const x = prove(site, { ...row, ...bad }, true); assert.deepEqual([x.fits, x.price, x.low, x.high], [true, null, null, null]) }
})
test('a quote that is not word for word drops the price', () => assert.equal(prove(site, { ...row, quote: 'Weddings start at $1,500' }, true).price, null))
test('a price page on another site is replaced by their own', () => assert.equal(prove(site, { ...row, page: 'https://elsewhere.com/x' }, true).page, 'https://annlee.com/'))
test('a far or unknown location does not fit unless their site says they travel there', () => {
  const web = { ...site, miles: null }
  assert.equal(prove(web, { ...row, miles_away: 230 }, true).fits, false)
  assert.equal(prove(web, { ...row, based_in: null, miles_away: null }, true).fits, false)
  assert.equal(prove(web, { ...row, based_in: null, miles_away: null, serves_quote: 'We travel anywhere in Kentucky' }, true).fits, true)
  assert.equal(prove(web, { ...row, based_in: null, miles_away: null, serves_quote: 'We travel nationwide' }, true).fits, false)
})
test('a missing answer never fits', () => assert.equal(prove(site, undefined, true).fits, false))
test('the page digest keeps the words around a price and respects its limit', () => {
  const long = { website: 'https://a.com/', pages: { 'https://a.com/pricing': 'x '.repeat(3000) + 'Gold package $2,200 for eight hours ' + 'y '.repeat(3000) } }
  assert.match(digest(long, 5000, 200), /Gold package \$2,200/); assert.ok(digest(long, 500, 200).length < 700)
})
test('a small amount with no per person unit is shown but never averaged', () => {
  assert.equal(usable('caterers', { low: 16.5, unit: 'total' }), false); assert.equal(usable('caterers', { low: 16.5, unit: 'per_person' }), true)
  assert.equal(usable('djs', { low: 1495, unit: 'total' }), true); assert.equal(usable('djs', { low: 250, unit: 'per_hour' }), false); assert.equal(usable('djs', { low: 900, unit: null }), false)
})
test('the backup search answers when every lookup is refused, and holds its own price', async () => {
  let down = true, used = 0; const o = { town: 'Shreveport', state: 'LA', category: 'venues' as const, signal: new AbortController().signal, onSpend: () => undefined }
  const first: FindVendors = async () => { if (down) throw new Error('no search results (12 lookups failed)'); return [] }; first.reserve = 0.15
  const find = withBackup(first, async () => { used++; return [] }); assert.equal(find.reserve, 0.15)
  await find(o); assert.deepEqual([used, find.reserve], [1, 0.95]); down = false; await find(o); assert.deepEqual([used, find.reserve], [1, 0.15])
  await assert.rejects(withBackup(async () => { throw new Error('Claude stopped with refusal') }, async () => { used++; return [] })(o)); assert.equal(used, 1)
})
