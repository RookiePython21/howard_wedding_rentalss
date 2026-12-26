import type { Config } from './config.js'
import type { Db, Q, Row } from './db.js'
import { mailHtml } from './mailhtml.js'
import { budgetEmail, type BudgetMail } from './budgetmail.js'
import { longDate } from '../../src/plan/workspace.js'
import { hasPlan, TIERS, usd, type Tier } from '../../src/plan/catalog.js'

export type Template = 'receipt' | 'restore' | 'report' | 'budget' | 'late' | 'reminder' | 'free_1' | 'free_2' | 'free_3' | 'kit_1' | 'planner_1' | 'abandoned'
const COMMERCIAL: Template[] = ['free_1', 'free_2', 'free_3', 'kit_1', 'planner_1', 'abandoned']
interface Mail { subject: string; text: string; html?: string; attachments?: { filename: string; content: string }[] }

export async function enqueue(q: Q, m: { dedupe: string; template: Template; to: string; customerId?: string | null; orderId?: string | null; payload?: object }) {
  const r = await q.query(
    `insert into plan_mail(dedupe, template, to_email, customer_id, order_id, payload, commercial) values($1,$2,$3,$4,$5,$6,$7)
     on conflict(dedupe) do nothing returning id`,
    [m.dedupe, m.template, m.to, m.customerId ?? null, m.orderId ?? null, JSON.stringify(m.payload ?? {}), COMMERCIAL.includes(m.template)])
  return r.rows.length > 0
}

export function render(template: Template, p: Row, c: Config): Mail {
  const link = (path: string) => `${c.origin}${path}`
  const help = `\n\nNeed help? Reply to this email or write to ${c.supportEmail}.\nHoward Wedding Rentals`
  const foot = `\n\nYou asked for planning tips and offers from Howard Wedding Rentals.\nUnsubscribe: ${link(`/api/plan/unsubscribe?t=${p.unsubscribe}`)}\nHoward Wedding Rentals, ${c.postalAddress}`
  switch (template) {
    case 'receipt': {
      const t = TIERS[p.tier as Tier]
      return { subject: `Your ${t.name} is ready`, text: `Thank you. ${p.tier === 'budget' ? 'Your wedding plan is ready' : 'Your files are ready'}.\n\nOpen ${p.tier === 'budget' ? 'it' : 'them'} in the browser you bought with:\n${link(p.tier === 'budget' ? '/plan/my-plan' : `/plan/order?order=${p.orderId}`)}${p.tier === 'budget' ? `\n\nThe Venue & Budget Kit files are here:\n${link(`/plan/order?order=${p.orderId}`)}` : hasPlan(p.tier) ? `\n\nYour online budget and vendor planner is included:\n${link('/plan/my-plan')}` : ''}\n\nOn another device, enter this email address here and we will send you a sign-in link:\n${link('/plan/access')}\n\nReceipt\n${t.name}: ${usd(p.subtotalCents)}${p.taxCents ? `\nTax: ${usd(p.taxCents)}` : ''}\nPaid: ${usd(p.paidCents)}\nOrder: ${p.orderId}\n\nOne payment. No subscription.${help}` }
    }
    case 'restore': return { subject: 'Your sign-in link', text: `Use this link to open your files. It works once and expires in 30 minutes.\n\n${link(`/plan/access#token=${p.token}`)}\n\nIf you did not ask for this, you can ignore it.${help}` }
    case 'report': return { subject: 'Your wedding budget report', text: `Your two-page report is attached. Every amount in it is one you entered.\n\nEdit it any time:\n${link('/plan/results')}\n\nWe only used this address to send the report.${help}`, attachments: [{ filename: 'Wedding-Budget-Report.pdf', content: p.pdf }] }
    case 'reminder': return { subject: `Payment due ${longDate(p.due)}: ${p.vendor}`, text: `A payment in your wedding plan is coming up.\n\n${p.vendor}, ${p.label}\n${usd(p.cents)} due ${longDate(p.due)}\n\nThis is the amount and date in your plan. Check it against your contract before you pay.\n\nOpen your plan and mark it paid:\n${link('/plan/my-plan#payments')}\n\nYou switched on payment reminders. Turn them off on the Payments tab.${help}` }
    case 'late': return { subject: `Late wedding budget: ${p.town}, ${p.state}`, text: `A couple asked for a free budget and does not have it yet.\n\nTown: ${p.town}, ${p.state}\nAsked: ${p.asked}\nRequest: ${p.id}\nProblem: ${p.mail ? `the email is ${p.mail}` : 'the vendor search has not finished'}\n\nThe shop keeps trying. You get one message per request.` }
    case 'budget': return budgetEmail(p as BudgetMail, c.origin, c.supportEmail)
    case 'free_1': return { subject: 'Does the venue price include the chairs?', text: `Before you compare two venues, ask what is inside each price: setup, teardown, chairs, and any food or bar minimum.\n\nHere is a message you can copy:\n"Could you quote ${p.guests ?? 120} guests with chairs, setup and cleanup included? Please separate required fees from refundable deposits."\n\nCompare two sample venues: ${link('/plan/venues')}${foot}` }
    case 'free_2': return { subject: 'How a $4,000 venue became $5,400', text: `In our example, Venue A costs $4,000. Chairs, setup and cleaning add $1,400, so it comes to $5,400.\n\nVenue B costs $5,100 with all three included. On the same terms, it is $300 less.\n\nThe Venue & Budget Kit does this for up to five real quotes. $9, one time: ${link('/plan/venues')}${foot}` }
    case 'free_3': return { subject: 'What changes if 20 more people come?', text: `At $75 a plate, 20 more dinners adds $1,500 before fees and taxes.\n\nThe exception is a food minimum. If you were already paying up to the minimum, those extra dinners may add nothing.\n\nSee how the planner tracks it: ${link('/plan/planner')}${foot}` }
    case 'kit_1': return { subject: 'Your first deposit belongs in two places', text: `When you sign with a venue, write down two numbers. The signed amount goes in your budget. The deposit goes in your payment list.\n\nKeep them apart and a $5,100 venue with $1,000 paid shows $4,100 left, not a cheaper venue.\n\nThe planner keeps both, and carries your venue comparison forward. Upgrade for $40: ${link('/plan/planner')}${foot}` }
    case 'planner_1': return { subject: 'Who takes the cards home?', text: `Pick three things before the day: the item, the person, and where it goes.\n\nCards: who holds the box, and whose car?\nGifts: who loads them, and where do they stay?\nAttire: who takes it back, and by when?\n\nThe handoff pack turns this into a short brief for each helper. $20 more: ${link('/plan/handoff')}${foot}` }
    case 'abandoned': return { subject: 'Need help opening the files?', text: `The workbooks open in Microsoft Excel. The PDFs open on any phone.\n\nIf a question stopped you, reply and we will answer it.\n\nPick up where you left off: ${link(p.returnPath ?? '/plan/venues')}${foot}` }
  }
}

/** Sends queued mail. A row is claimed first, and the provider gets a stable idempotency key, so a
 *  crash or a second worker cannot send the same message twice. */
export async function drainMail(db: Db, c: Config, limit = 20, only?: string): Promise<{ sent: number; failed: number; held: number }> {
  const out = { sent: 0, failed: 0, held: 0 }
  if (!c.mailKey || !c.mailFrom) {
    out.held = Number((await db.query(`select count(*) n from plan_mail where status='queued'`)).rows[0].n)
    return out
  }
  const claimed = await db.query(
    `update plan_mail set status='sending', attempts=attempts+1 where id in (
       select id from plan_mail where status in ('queued','retry') and attempts<5 and ($2::text is null or dedupe=$2) order by id limit $1 for update skip locked) returning *`, [limit, only ?? null])
  for (const m of claimed.rows) {
    try {
      const body = render(m.template, m.payload ?? {}, c)
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${c.mailKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `plan-mail-${m.id}` },
        body: JSON.stringify({ from: c.mailFrom, to: [m.to_email], reply_to: c.supportEmail, ...body, html: body.html ?? mailHtml(body, c.origin),
          ...(m.commercial ? { headers: { 'List-Unsubscribe': `<${c.origin}/api/plan/unsubscribe?t=${m.payload.unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : {}) }),
      })
      if (!r.ok) throw new Error(`mail provider returned ${r.status}`)
      await db.query(`update plan_mail set status='sent', sent_at=now(), payload=null, last_error=null where id=$1`, [m.id])
      out.sent++
    } catch (e) {
      await db.query(`update plan_mail set status=case when attempts>=5 then 'failed' else 'retry' end, last_error=$2 where id=$1`, [m.id, String((e as Error).message).slice(0, 200)])
      await db.query(`insert into plan_events(dedupe,name,order_id) values($1,'delivery_failure',$2) on conflict do nothing`, [`mailfail:${m.id}`, m.order_id])
      out.failed++
    }
  }
  return out
}
