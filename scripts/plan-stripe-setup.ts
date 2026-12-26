// Creates (or updates the names of) the digital products. Safe to run again.
// node --env-file=.env --import tsx scripts/plan-stripe-setup.ts          sandbox
// A live key is refused unless you add --live.
import Stripe from 'stripe'
import { TIER_ORDER, TIERS } from '../src/plan/catalog.js'

const key = process.env.PLAN_STRIPE_SECRET_KEY || process.env.STRIPE_TEST_SECRET_KEY || ''
const live = /^(sk|rk)_live_/.test(key)
if (!key) throw new Error('Set PLAN_STRIPE_SECRET_KEY first.')
if (live && !process.argv.includes('--live')) throw new Error('That is a live key. Add --live if you mean it.')
// The picture on Stripe's checkout page. Publish the site first: Stripe loads it from there.
const PHOTO: Partial<Record<(typeof TIER_ORDER)[number], string>> = { budget: 'https://www.howardweddingrentals.com/plan/product-planner.jpg', website: 'https://www.howardweddingrentals.com/plan/product-website.jpg' }
const stripe = new Stripe(key, { apiVersion: '2024-06-20' })
for (const t of TIER_ORDER) {
  const id = `hwr_plan_${t}`, name = TIERS[t].name, description = TIERS[t].summary, images = PHOTO[t] ? { images: [PHOTO[t]!] } : {}
  const old = await stripe.products.retrieve(id).catch((e) => { if (e.code === 'resource_missing') return null; throw e })
  const p = old ? await stripe.products.update(id, { name, description, active: true, ...images }) : await stripe.products.create({ id, name, description, ...images, shippable: false, metadata: { app: 'hwr_plan' } })
  console.log(old ? 'updated' : 'created', p.id, p.name, p.livemode ? 'LIVE' : 'sandbox')
}
