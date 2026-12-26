// Every sales and service email with made-up details. Writes pictures of each one, or sends them to one address you own.
// node --env-file=<env> --import tsx scripts/plan-email-preview.ts <folder> [--send you@example.com]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '../server/plan/config.js'
import { render, type Template } from '../server/plan/mail.js'
import { mailHtml } from '../server/plan/mailhtml.js'
import { unsubscribeToken } from '../server/plan/followups.js'

const [folder, flag, to] = process.argv.slice(2), c = config(), unsubscribe = unsubscribeToken(c, 'preview')
const T1 = { town: 'Cookeville', guests: 120, perGuest: 18.5, existing: false }
const ALL: [string, string, Template, object][] = [
  ['1-T1', 'New sign-ups, 4 hours after the budget', 't1', T1], ['1b-T1-existing', 'The 6 who already ticked the box', 't1', { ...T1, existing: true }], ['1c-T1-no-price', 'No per-guest price found near them', 't1', { ...T1, perGuest: null }],
  ['2-T2', '48 hours', 't2', { venue: true }], ['2b-T2-catering', '48 hours, did not ask for venues', 't2', { venue: false }], ['3-T3', '96 hours', 't3', {}],
  ['4-R1', '24 hours after an unpaid checkout', 'r1', {}], ['5-A1', 'Bought, not used after 48 hours', 'a1', {}],
  ['6-Erase', 'The people who did not tick the box, about day 25', 'erase', { town: 'Cookeville', sent: '2026-12-25', gone: '2027-01-24' }],
]
mkdirSync(folder, { recursive: true })
for (const [id, who, template, p] of ALL) {
  const { preview, cta, ...m } = render(template, { ...p, unsubscribe }, c), html = mailHtml({ ...m, preview, cta }, c.origin)
  writeFileSync(join(folder, `${id}.html`), html); writeFileSync(join(folder, `${id}.txt`), `Subject: ${m.subject}\nPreview: ${preview ?? ''}\n\n${m.text}`)
  if (flag === '--send' && to) {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${c.mailKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `preview-${id}-${new Date().toISOString().slice(0, 16)}` }, body: JSON.stringify({ from: c.mailFrom, to: [to], reply_to: c.supportEmail, subject: `[Preview ${id}: ${who}] ${m.subject}`, text: m.text, html }) })
    console.log(id, r.status); await new Promise((k) => setTimeout(k, 600))
  } else console.log(id, m.subject)
}
