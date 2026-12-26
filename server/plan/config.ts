import type { Tier } from '../../src/plan/catalog.js'

// Every setting the planning shop reads. Names only live here and in docs/plan/SETUP.md.
export function config(env: NodeJS.ProcessEnv = process.env) {
  const stripeKey = env.PLAN_STRIPE_SECRET_KEY ?? ''
  const live = stripeKey.startsWith('sk_live_') || stripeKey.startsWith('rk_live_')
  return {
    stripeKey, live, jobsOnVisit: live,
    webhookSecret: env.PLAN_STRIPE_WEBHOOK_SECRET ?? '',
    databaseUrl: env.PLAN_DATABASE_URL ?? '',
    signingSecret: env.PLAN_SIGNING_SECRET ?? '',
    adminToken: env.PLAN_ADMIN_TOKEN ?? '',
    cronSecret: env.CRON_SECRET ?? '',
    origin: (env.PLAN_ORIGIN ?? '').replace(/\/$/, ''),
    // Checkout stays off until switched on, and a live key also needs the owner's sign-off on
    // refund terms, tax and licence (PLAN_LIVE_APPROVED=yes).
    checkoutEnabled: env.PLAN_CHECKOUT_ENABLED === 'yes' && (!live || env.PLAN_LIVE_APPROVED === 'yes'),
    taxEnabled: env.PLAN_TAX_ENABLED === 'yes',
    refundTerms: env.PLAN_REFUND_TERMS ?? '',
    mailKey: env.PLAN_RESEND_API_KEY ?? '',
    mailFrom: env.PLAN_MAIL_FROM ?? '',
    mailWebhookSecret: env.PLAN_RESEND_WEBHOOK_SECRET ?? '',
    postalAddress: env.PLAN_POSTAL_ADDRESS ?? '',
    supportEmail: env.PLAN_SUPPORT_EMAIL || 'contact@howardweddingrentals.com',
    // Where replies to our emails go. Falls back to the support address.
    replyTo: env.PLAN_REPLY_TO || env.PLAN_SUPPORT_EMAIL || 'contact@howardweddingrentals.com',
    // Where the shop writes when a couple's free budget is late.
    alertEmail: env.PLAN_ALERT_EMAIL || env.PLAN_SUPPORT_EMAIL || 'contact@howardweddingrentals.com',
    // What new buyers may choose. The website opens with PLAN_WEBSITE_SALES=yes. PLAN_OLD_PRODUCTS=off retires the $9, $49 and $69 products.
    forSale: (['venue', 'budget', 'planner', 'complete', 'website'] as Tier[]).filter((t) => t === 'budget' || (t === 'website' ? env.PLAN_WEBSITE_SALES === 'yes' : env.PLAN_OLD_PRODUCTS !== 'off')),
    followupsEnabled: env.PLAN_FOLLOWUPS_ENABLED === 'yes',
    metaPixelId: env.VITE_META_PIXEL_ID ?? '',
    metaCapiToken: env.PLAN_META_CAPI_TOKEN ?? '',
    // Reads daily ad spend for the CAC numbers. Needs only ads_read. Off until both are set.
    metaAdsToken: env.PLAN_META_ADS_TOKEN ?? '',
    metaAdAccount: (env.PLAN_META_AD_ACCOUNT ?? '').replace(/^act_/, ''),
    // Town budgets. Off until a key is set. The dollar cap covers any 24 hours, all visitors together.
    aiKey: env.PLAN_ANTHROPIC_API_KEY ?? '',
    // With a treg token the low-cost search runs. Without one, Claude does its own searching, at about 30 times the price.
    tregToken: env.PLAN_TREG_TOKEN ?? '',
    budgetDailyUsd: Number(env.PLAN_BUDGET_DAILY_USD ?? 0) || 0,
    retentionDays: 7,
  }
}
export type Config = ReturnType<typeof config>
