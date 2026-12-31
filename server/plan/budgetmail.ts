// The town budget email: the range first, then the vendors and posted prices behind it.
import { budgetRow, budgetTotal, dollars, PICK_LABEL, span, summarize, vendorCost, verdict, type BudgetResult, type Pick, type Vendor } from '../../src/plan/budget.js'

import { say, sells } from '../../src/plan/gets.js'
import type { Offer } from '../../src/plan/build.js'
export type BudgetMail = BudgetResult & { offer?: Offer | null; /** They already bought the plan. */ owned?: boolean; /** Opens the couple's own numbers from any device. */ token?: string; /** Set when this email also starts the planning tips. */ unsubscribe?: string; address?: string }
const INK = '#2c1f0e', WINE = '#7d5a1f', GOLD = '#c9a96e', SOFT = '#6b5744', SERIF = "'Playfair Display',Georgia,'Times New Roman',serif", SANS = 'Raleway,Arial,Helvetica,sans-serif'
const e = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const a = (u: string, t: string) => `<a href="${e(u)}" style="color:${WINE};font-weight:bold;text-decoration:underline;white-space:nowrap">${t}</a>`
const tel = (d: string) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`
const PIC: Partial<Record<Pick, string>> = { venues: 'venues', caterers: 'caterers', photographers: 'photographers', djs: 'djs' }

export function budgetEmail(p: BudgetMail, origin: string, support: string): { subject: string; text: string; html: string } {
  const rows = p.rows.map((r) => ({ ...r, label: PICK_LABEL[r.category], range: budgetRow(r.vendors ?? [], p.guests) }))
  const total = budgetTotal(rows.map((r) => r.range)), all = rows.length, any = total.counted > 0
  const none = (r: (typeof rows)[number]) => (r.vendors === null ? 'We could not finish this search' : r.vendors.length ? 'No posted prices found. Ask for a quote' : 'No vendors found nearby')
  const basis = (r: (typeof rows)[number]) => (r.range ? (r.range.priced === 1 ? `${dollars(r.range.mean)}, from the only posted price` : `Average ${dollars(r.range.mean)}, from ${r.range.priced} posted prices`) : none(r))
  const date = new Date(`${p.checkedOn}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  const each = (v: Vendor) => { const c = vendorCost(v, p.guests); return c !== null && v.unit === 'per_guest' ? `About ${dollars(c)} for ${p.guests} guests` : '' }
  const partial = any && total.counted < all ? `This covers ${total.counted} of the ${all} things you picked. We found no posted prices for the rest, so the full cost will be higher.` : ''
  const how = 'How we got this: we averaged the prices these vendors post on their own sites, then took off $1,000 for the low end and added $1,000 for the high end. The low end never goes below the cheapest price we found.'
  const caution = `This is an approximate budget, not a quote. Many posted prices are starting prices, and tax, tips and travel are often extra. We checked them on ${date}. Prices change, so confirm before you book.`
  const ask = `"Hi! We are getting married near ${p.town} and like your work. Are you open on [date], and what would it cost for ${p.guests} guests? Please list any required fees, tax and the deposit. Thank you!"`
  const v = verdict(summarize(p)), own = p.budgetCents ? dollars(p.budgetCents / 100) : ''
  const versus = v.kind === 'over' ? `Your budget is ${own}. The average here is about ${dollars(v.by)} more than that.` : v.kind === 'unknown' ? '' : `Your budget is ${own}. The average here leaves about ${dollars(v.by)} for everything else.`
  const next = p.owned ? `${origin}/plan/my-plan` : `${origin}/plan/budget-planner${p.token ? `#b=${p.token}` : ''}`
  const mine: ReturnType<typeof say> = p.owned ? { title: ['Your wedding plan', 'is already yours.'], text: 'There is nothing to buy. Open your plan to see your vendors and choose who to book.', notes: [], cta: 'Open my wedding plan' } : say(p.offer ?? null), title = mine.title, sold = !p.owned && sells(p.offer)
  const offer = `${mine.text} ${mine.help ? `${mine.help} ` : ''}${mine.notes.join(' ')}${sold ? ' See the vendors we suggest and choose the ones you like. You also get backups, a second search for lower prices, and an email to each vendor, already written.' : ''}`.trim()
  const subject = any ? `Your ${p.town} wedding budget: ${span(total)}` : `Your ${p.town} wedding vendor list`
  const foot = `We found these vendors with an AI search and checked them against each vendor's own site. No one paid to be on this list, and we have not worked with every vendor here, so read reviews and ask for a contract. See something wrong? Reply and we will fix it.`

  const tips = p.unsubscribe ? 'We’ll also send a few planning tips and offers.' : ''

  const text = [
    any ? `Your approximate wedding budget near ${p.town}, ${p.state}, for ${p.guests} guests: ${span(total)}` : `We found vendors near ${p.town}, ${p.state}, but none of them post prices online. Use the message below to ask.`,
    ...(versus ? [versus] : []), ...(partial ? [partial] : []), rows.map((r) => `${r.label}: ${r.range ? `${span(r.range)}. ${basis(r)}` : none(r)}`).join('\n'), ...(any ? [how] : []), caution,
    ...rows.filter((r) => r.vendors?.length).map((r) => `${r.label.toUpperCase()}\n\n${r.vendors!.map((v) => [`${v.name}, ${v.town}, ${v.state}`, v.price ?? 'No price on their site', each(v), v.covers, v.phone && tel(v.phone), v.website].filter(Boolean).join('\n')).join('\n\n')}`),
    `Need a price? Copy this:\n${ask}`, `${title.join(' ')}\n${offer}${sold ? ' $27, one time.' : ''}\n${next}`, foot, `Questions? Reply or write to ${support}.\nHoward Wedding Rentals`, ...(tips ? [`${tips}\nUnsubscribe: ${p.unsubscribe}\nHoward Wedding Rentals, ${p.address}`] : []),
  ].join('\n\n')

  const card = (v: Vendor) => `<tr><td style="padding:0 0 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #eadfca;border-top:3px solid ${GOLD}">
<tr><td style="padding:14px 18px 10px;font:14px/20px ${SANS};color:${SOFT}"><div style="font:normal 20px/26px ${SERIF};color:${INK}">${e(v.name)}</div>${e(v.town)}, ${e(v.state)}</td></tr>
<tr><td bgcolor="#faf7ef" style="padding:10px 18px;font:14px/20px ${SANS};color:${SOFT}"><div style="font:bold 17px/24px ${SANS};color:${v.price ? INK : WINE}">${v.price ? e(v.price) : 'No price on their site. Send the message below.'}</div>${[each(v), v.covers].filter(Boolean).map((s) => `<div>${e(s!)}</div>`).join('')}</td></tr>
<tr><td style="padding:8px 18px 12px;font:15px/28px ${SANS};color:${INK}">${v.phone ? `<a href="tel:+1${v.phone}" style="color:${INK};font-weight:bold;text-decoration:none">${tel(v.phone)}</a>` : 'No phone found'} &nbsp;&nbsp; ${a(v.website, 'Website')}${v.pricePage ? ` &nbsp;&nbsp; ${a(v.pricePage, 'Price page')}` : ''}</td></tr></table></td></tr>`
  const head = (t: string, s: string, pic?: string) => `<tr><td style="padding:34px 0 16px">${pic ? `<img src="${origin}/plan/photo/mail-${pic}.jpg" width="540" alt="" style="display:block;width:100%;height:auto;border:0;margin-bottom:20px">` : ''}<div style="font:normal 27px/33px ${SERIF};color:${INK}">${t}</div><div style="width:56px;height:2px;line-height:2px;font-size:0;background:${GOLD};margin-top:10px">&nbsp;</div><div style="font:15px/22px ${SANS};color:${SOFT};padding-top:12px">${s}</div></td></tr>`
  const line = (r: (typeof rows)[number]) => `<tr><td style="padding:13px 10px 13px 0;border-bottom:1px solid #eadfca;font:bold 16px/22px ${SANS};color:${INK}">${r.label}<div style="font:14px/20px ${SANS};color:${SOFT}">${basis(r)}</div></td><td align="right" style="padding:13px 0;border-bottom:1px solid #eadfca;font:bold 17px/22px ${SANS};color:${INK};white-space:nowrap">${r.range ? span(r.range) : '&ndash;'}</td></tr>`
  const para = (s: string) => `<tr><td colspan="2" style="padding:16px 0 0;font:15px/23px ${SANS};color:${INK}">${e(s)}</td></tr>`
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(subject)}</title></head>
<body style="margin:0;background:#f5edd8"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f5edd8"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:100%;max-width:600px">
<tr><td align="center" style="padding:20px"><a href="${origin}/"><img src="${origin}/plan/logo.png" width="180" alt="Howard Wedding Rentals" style="display:block;border:0;width:180px;height:auto"></a></td></tr>
<tr><td><img src="${origin}/plan/photo/email-banner.jpg" width="600" alt="" style="display:block;width:100%;height:auto;border:0"></td></tr>
<tr><td bgcolor="${INK}" align="center" style="padding:30px 24px;border-top:3px solid ${GOLD};font:16px/24px ${SANS};color:#ffffff"><h1 style="margin:0 0 8px;font:normal 24px/31px ${SERIF};color:#ffffff">Your approximate wedding budget</h1>${any ? `<div style="font:normal 36px/44px ${SERIF};color:#e6cb95">${span(total)}</div>` : ''}<div style="padding-top:8px">${e(p.town)}, ${e(p.state)} &nbsp;|&nbsp; ${p.guests} guests</div></td></tr>
<tr><td style="padding:14px 28px 30px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${versus ? para(versus) : ''}${rows.map(line).join('')}${partial ? para(partial) : ''}${any ? para(how) : ''}${para(caution)}</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${rows.filter((r) => r.vendors?.length).map((r) => head(r.label, r.range ? `Budget ${span(r.range)}. ${basis(r)}.` : `${none(r)}.`, PIC[r.category]) + r.vendors!.map(card).join('')).join('')}
<tr><td style="padding:22px 0 0"><div style="background:#faf7ef;border-left:3px solid ${GOLD};padding:20px;font:15px/23px ${SANS};color:${INK}"><strong style="font:bold 19px/25px ${SERIF}">Need a price? Copy this</strong><br>${e(ask)}</div></td></tr></table></td></tr>
<tr><td bgcolor="${INK}" style="padding:30px 28px;border-top:3px solid ${GOLD}"><div style="font:normal 26px/32px ${SERIF};color:#ffffff">${e(title[0])} <em style="color:#e6cb95">${e(title[1])}</em></div><div style="font:16px/25px ${SANS};color:#e9e2d6;padding:10px 0 18px">${e(offer)}${sold ? ' $27, one time.' : ''}</div><table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="${GOLD}" style="border-radius:3px"><a href="${e(next)}" style="display:inline-block;padding:15px 28px;font:bold 16px/20px ${SANS};color:${INK};text-decoration:none">${e(mine.cta)}</a></td></tr></table></td></tr>
<tr><td style="padding:24px 28px 30px;font:13px/20px ${SANS};color:${SOFT}">${e(foot)}<br><br>Questions? Reply or write to ${e(support)}.<br>Howard Wedding Rentals${tips ? `<br><br>${tips} <a href="${e(p.unsubscribe!)}" style="color:${WINE}">Unsubscribe</a><br>${e(p.address ?? '')}` : ''}</td></tr>
</table></td></tr></table></body></html>`
  return { subject, text, html }
}
