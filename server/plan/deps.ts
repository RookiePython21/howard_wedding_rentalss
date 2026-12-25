import Stripe from 'stripe'
import { config } from './config.js'
import { pgDb } from './db.js'
import { waitUntil } from '@vercel/functions'
import { localFinder, tregLookup } from './localsearch.js'
import { vendorFinder } from './vendors.js'
import type { Deps } from './handlers.js'
import { buildReportPdf } from '../../src/plan/report.js'

let cached: Deps | null = null
export function productionDeps(): Deps | null {
  if (cached) return cached
  const c = config()
  if (!c.databaseUrl || !c.stripeKey || c.signingSecret.length < 32) return null
  cached = { config: c, db: pgDb(c.databaseUrl), stripe: new Stripe(c.stripeKey, { apiVersion: '2024-06-20', maxNetworkRetries: 2 }), reportPdf: async (d) => buildReportPdf(d),
    findVendors: c.aiKey ? (c.tregToken ? localFinder(c.aiKey, tregLookup(c.tregToken)) : vendorFinder(c.aiKey)) : null, background: (p) => waitUntil(p) }
  return cached
}
