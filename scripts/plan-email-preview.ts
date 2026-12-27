// Every sales and service email with made-up details. Writes pictures of each one, or sends them to one address you own.
// node --env-file=<env> --import tsx scripts/plan-email-preview.ts <folder> [--send you@example.com [7-C1,8-C2] [b]]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '../server/plan/config.js'
import { render, type Template } from '../server/plan/mail.js'
import { mailHtml } from '../server/plan/mailhtml.js'
import { offerOf } from '../src/plan/build.js'
import { sampleFound } from '../src/plan/samplePlan.js'
import { unsubscribeToken } from '../server/plan/followups.js'

const UP = { due: 5200, paid: 2700 }, NEW = { due: 7900, paid: 0 }
const [folder, flag, to, only, variant = 'a'] = process.argv.slice(2), c = config(), unsubscribe = unsubscribeToken(c, 'preview')
// One made-up couple, with each answer the free check can give.
const at = (dollars: number | null) => ({ token: 'preview', offer: offerOf({ ...sampleFound(), town: 'Cookeville', budgetCents: dollars === null ? null : dollars * 100 }, ['photographers']) }), FITS = at(15000)
const T1 = { ...FITS, town: 'Cookeville', guests: 120, perGuest: 18.5, existing: false }
const ALL: [string, string, Template, object][] = [
  ['1-T1', 'New sign-ups, 4 hours after the budget', 't1', T1], ['1b-T1-existing', 'The 6 who already ticked the box', 't1', { ...T1, existing: true }], ['1c-T1-no-price', 'No per-guest price found near them', 't1', { ...T1, perGuest: null }],
  ['2-T2', '48 hours', 't2', { ...FITS, venue: true }], ['2c-T2-short', '48 hours, their number does not fit', 't2', { ...at(8000), venue: true }], ['2b-T2-catering', '48 hours, did not ask for venues', 't2', { ...FITS, venue: false }], ['3-T3', '96 hours', 't3', FITS], ['3b-T3-no-number', '96 hours, gave no budget', 't3', at(null)],
  ['4-R1', '24 hours after an unpaid checkout', 'r1', FITS], ['5-A1', 'Bought, not used after 48 hours', 'a1', {}],
  ['7-C1', 'Planner buyers, 24 hours after first use', 'c1', UP], ['8-C2', 'Planner buyers, 72 hours', 'c2', UP], ['9-C3', 'Planner buyers, 120 hours', 'c3', UP], ['9b-C3-soon', 'Same, wedding under 90 days away', 'c3', { ...UP, soon: true }],
  ['10-R2', '24 hours after an unpaid website checkout, planner buyer', 'r2', UP], ['10b-R2-new', 'Same, has bought nothing', 'r2', NEW],
  ['11-W1', 'Bought the website, set up but not published after 48 hours', 'w1', { started: true }], ['11b-W1-not-started', 'Bought the website, not started after 48 hours', 'w1', { started: false }],
  ['12-News', 'Signed up before the website launch, finished T1 to T3', 'news', NEW],
  ['6-Erase', 'The people who did not tick the box, about day 25', 'erase', { town: 'Cookeville', sent: '2026-12-25', gone: '2027-01-24' }],
]
mkdirSync(folder, { recursive: true })
for (const [id, who, template, p] of ALL.filter(([id]) => !only || only.split(',').includes(id))) {
  const { preview, cta, ...m } = render(template, { ...p, unsubscribe, variant }, c), html = mailHtml({ ...m, preview, cta }, c.origin)
  writeFileSync(join(folder, `${id}.html`), html); writeFileSync(join(folder, `${id}.txt`), `Subject: ${m.subject}\nPreview: ${preview ?? ''}\n\n${m.text}`)
  if (flag === '--send' && to) {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${c.mailKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `preview-${id}-${variant}-${new Date().toISOString().slice(0, 16)}` }, body: JSON.stringify({ from: c.mailFrom, to: [to], reply_to: c.supportEmail, subject: `[Preview ${id}: ${who}] ${m.subject}`, text: m.text, html }) })
    console.log(id, r.status); await new Promise((k) => setTimeout(k, 600))
  } else console.log(id, m.subject)
}
