import type { Config } from './config.js'
import type { Db, Q, Row } from './db.js'
import { mailHtml } from './mailhtml.js'
import { budgetEmail, type BudgetMail } from './budgetmail.js'
import { longDate } from '../../src/plan/workspace.js'
import { hasPlan, TIERS, usd, WEBSITE_REFUND, type Tier } from '../../src/plan/catalog.js'

export type Template = 'receipt' | 'restore' | 'report' | 'budget' | 'late' | 'reminder' | 'erase' | 'replies' | 'hosting' | 'partner' | 't1' | 't2' | 't3' | 'r1' | 'a1' | 'c1' | 'c2' | 'c3' | 'r2' | 'w1' | 'news'
const COMMERCIAL: Template[] = ['t1', 't2', 't3', 'r1', 'a1', 'c1', 'c2', 'c3', 'r2', 'w1', 'news']
interface Mail { subject: string; /** The grey line beside the subject in an inbox. */ preview?: string; /** Words on the button for the last link. */ cta?: string; text: string; html?: string; attachments?: { filename: string; content: string }[] }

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
  const promo = (step: string, see: string) => link(`/plan/budget-planner?see=${see}&utm_source=hwr&utm_medium=email&utm_campaign=planner&utm_content=${step}`)
  const foot = `\n\nThe Howard Wedding Rentals team\n\nYou're getting planning tips and offers because you asked us for a free wedding budget.\nUnsubscribe: ${link(`/api/plan/unsubscribe?t=${p.unsubscribe}`)}\nHoward Wedding Rentals, ${c.postalAddress}`
  // The website emails. `due` and `paid` are cents, worked out from what this person owns just before sending.
  const site = (step: string, see: string) => link(`/plan/website?see=${see}&utm_source=hwr&utm_medium=email&utm_campaign=website&utm_content=${step}`)
  const price = p.paid ? `The ${usd(p.paid)} you already paid comes off, so it's ${usd(p.due)} more, one time. That includes 18 months of hosting, and it doesn't renew.` : `It's ${usd(p.due ?? 0)}, one time, with our budget planner included. You get 18 months of hosting, and it doesn't renew.`
  const signIn = p.paid ? `\n\nOn a new phone or computer? Sign in with this email address first, so your ${usd(p.paid)} comes off the price:\n${link('/plan/access?next=/plan/website')}` : ''
  switch (template) {
    case 'receipt': {
      const t = TIERS[p.tier as Tier]
      return { subject: `Your ${t.name} is ready`, text: `Thank you. ${p.tier === 'website' ? 'Your wedding website is ready to set up' : p.tier === 'budget' ? 'Your wedding plan is ready' : 'Your files are ready'}.\n\nOpen ${p.tier === 'budget' || p.tier === 'website' ? 'it' : 'them'} in the browser you bought with:\n${link(p.tier === 'website' ? '/plan/my-plan#website' : p.tier === 'budget' ? '/plan/my-plan' : `/plan/order?order=${p.orderId}`)}${p.tier === 'website' ? `\n\nIt takes three steps: your names and date, your guest list, then publish. Nobody can see it until you do.\n\nYour workbooks and guides are here:\n${link(`/plan/order?order=${p.orderId}`)}` : p.tier === 'budget' ? `\n\nThe Venue & Budget Kit files are here:\n${link(`/plan/order?order=${p.orderId}`)}` : hasPlan(p.tier) ? `\n\nYour online budget and vendor planner is included:\n${link('/plan/my-plan')}` : ''}${hasPlan(p.tier) && p.tier !== 'website' ? '\n\nStart with one vendor. Record the quoted total and mark any fees you still need to confirm.' : ''}\n\nOn another device, enter this email address here and we will send you a sign-in link:\n${link('/plan/access')}\n\nReceipt\n${t.name}: ${usd(p.subtotalCents)}${p.taxCents ? `\nTax: ${usd(p.taxCents)}` : ''}\nPaid: ${usd(p.paidCents)}\nOrder: ${p.orderId}\n\nOne payment. No subscription.${help}` }
    }
    case 'restore': return { subject: 'Your sign-in link', text: `Use this link to open your files. It works once and expires in 30 minutes.\n\n${link(`/plan/access#token=${p.token}`)}\n\nIf you did not ask for this, you can ignore it.${help}` }
    case 'report': return { subject: 'Your wedding budget report', text: `Your two-page report is attached. Every amount in it is one you entered.\n\nEdit it any time:\n${link('/plan/results')}\n\nWe only used this address to send the report.${help}`, attachments: [{ filename: 'Wedding-Budget-Report.pdf', content: p.pdf }] }
    case 'reminder': return { subject: `Payment due ${longDate(p.due)}: ${p.vendor}`, text: `A payment in your wedding plan is coming up.\n\n${p.vendor}, ${p.label}\n${usd(p.cents)} due ${longDate(p.due)}\n\nThis is the amount and date in your plan. Check it against your contract before you pay.\n\nOpen your plan and mark it paid:\n${link('/plan/my-plan#payments')}\n\nYou switched on payment reminders. Turn them off on the Payments tab.${help}` }
    case 'replies': return { subject: p.households === 1 ? `New RSVP from ${p.names[0]}` : `${p.households} new RSVPs today`, preview: `${p.yes} yes so far. ${p.waiting} still to answer.`, cta: 'Open my guest list', text: `${p.names.join('\n')}\n\nSo far, ${p.yes} ${p.yes === 1 ? 'guest is' : 'guests are'} coming, ${p.no} can't make it and ${p.waiting} ${p.waiting === 1 ? 'has' : 'have'} not answered.\n\nOpen my guest list:\n${link('/plan/my-plan#guests')}\n\nWe send this at most once a day, when someone replies. Turn it off on the Website tab.${help}` }
    case 'hosting': return { subject: `Your wedding website closes on ${longDate(p.until)}`, cta: 'Download my guest list', text: `Your 18 months of hosting end on ${longDate(p.until)}. After that day guests can't open the site or reply.\n\nDownload anything you want to keep. We erase the guest list, replies and photo 30 days after it closes. Your budget planner stays open.\n\nDownload my guest list:\n${link('/plan/my-plan#guests')}${help}` }
    case 'partner': return { subject: `${p.from} shared a wedding plan with you`, cta: 'Get my sign-in link', text: `You can now open the same budget, guest list and wedding website. Changes either of you make are saved for both.\n\nSign in with this email address, ${p.email}.\n\nGet my sign-in link:\n${link('/plan/access?next=/plan/my-plan')}\n\nNot expecting this? You can ignore it.${help}` }
    case 'late': return { subject: `Late wedding budget: ${p.town}, ${p.state}`, text: `A couple asked for a free budget and does not have it yet.\n\nTown: ${p.town}, ${p.state}\nAsked: ${p.asked}\nRequest: ${p.id}\nProblem: ${p.mail ? `the email is ${p.mail}` : 'the vendor search has not finished'}\n\nThe shop keeps trying. You get one message per request.` }
    case 'budget': return budgetEmail({ ...(p as BudgetMail), ...(p.unsubscribe ? { unsubscribe: link(`/api/plan/unsubscribe?t=${p.unsubscribe}`), address: c.postalAddress } : {}) }, c.origin, c.supportEmail)
    case 'erase': return { subject: `We erase your free budget on ${longDate(p.gone)}`, cta: 'Run a new free budget', text: `You asked us for a wedding budget near ${p.town}. We delete free budgets after 30 days, so our copy goes on ${longDate(p.gone)}.\n\nYour own copy is the email we sent on ${longDate(p.sent)}. If you're still using it, save or print that email.\n\nPrices change, so you can run a new one any time. It's free.\n\nRun a new free budget:\n${link('/plan/cost')}${help}` }
    case 't1': {
      const ten = p.perGuest ? usd(Math.round(p.perGuest * 1000)) : null
      return { subject: `Planning for ${p.guests} guests? What would 10 more cost?`, preview: 'Check the catering minimum before you change the list.', cta: 'Try it with our guest list, $27', text: [
        ...(p.existing ? [`You asked us for a wedding budget near ${p.town} a few days ago. Here's one thing to try with it.`] : []),
        ten ? `The lowest per-guest catering price we found posted near ${p.town} was ${usd(Math.round(p.perGuest * 100))}. At that price, 10 more guests would add about ${ten}, before fees and tax.` : `Say dinner costs $50 a person. Ten more guests would add about $500, before fees and tax.`,
        `There's one catch. Many caterers have a minimum. If you're still under it, those 10 guests could add nothing. If you're over it, you pay for every one.`,
        `So before you add or cut names, ask your caterer: "What is your minimum, and what does each guest cost after that?"`,
        `The Wedding Budget & Vendor Planner starts with the numbers you already have. Change the guest count and see what moves. It's $27, one time.`, `Try it with our guest list, $27:\n${promo('t1', 'guests')}`].join('\n\n') + foot }
    }
    case 't2': return p.venue
      ? { subject: 'Which venue costs less, $2,500 or $3,000?', preview: 'Chairs and setup can flip the answer.', cta: 'Compare my vendors, $27', text: `Imagine two venues you love.\n\nVenue A charges $2,500. Chairs add $450 and setup adds $250. That makes $3,200.\n\nVenue B charges $3,000, with chairs and setup included.\n\nWith everything else equal, Venue B costs $200 less.\n\nBefore you choose, ask both venues to put what's included in writing. The planner then lines up the full totals side by side and flags anything you still need to ask. It's $27, one time.\n\nCompare my vendors, $27:\n${promo('t2', 'compare')}${foot}` }
      : { subject: 'Which catering quote costs less?', preview: 'Staff and equipment can flip the answer.', cta: 'Compare my vendors, $27', text: `Imagine two caterers you love.\n\nCaterer A quotes $2,500. Staff add $450 and equipment adds $250. That makes $3,200.\n\nCaterer B quotes $3,000, with staff and equipment included.\n\nWith everything else equal, Caterer B costs $200 less.\n\nBefore you choose, ask both caterers to put what's included in writing. The planner then lines up the full totals side by side and flags anything you still need to ask. It's $27, one time.\n\nCompare my vendors, $27:\n${promo('t2', 'compare')}${foot}` }
    case 't3': return { subject: 'Before you pay a wedding deposit', preview: 'Copy this question into your next vendor email.', cta: 'Get the messages and planner, $27', text: `Here's a question worth asking before you sign anything.\n\n"If we go an hour over our end time, what would you charge, and when does the clock start?"\n\nThen ask whether cleanup counts toward that time. You'll know how much room to leave at the end of the night.\n\nThe planner writes more messages like this from your own plan: full quotes, missing fees, a smaller package. It also keeps the answers beside your deposits and due dates. It's $27, one time.\n\nGet the messages and planner, $27:\n${promo('t3', 'messages')}${foot}` }
    case 'r1': return { subject: 'Still deciding about the budget planner?', preview: "See what's included, or reply with a question.", cta: 'Go back to the planner', text: `You started to buy the Wedding Budget & Vendor Planner and stopped. That's fine. If you're still deciding, look at this part first.\n\nPut two vendor totals side by side, with delivery and setup counted in. The lower first price is not always the lower bill.\n\nIt's one payment of $27, with no subscription.${c.refundTerms ? ` ${c.refundTerms}` : ''}\n\nHave a question first? Reply to this email and we'll answer it.\n\nGo back to the planner:\n${promo('r1', 'compare')}${foot}` }
    case 'a1': return { subject: 'Start with just one vendor', preview: 'You can leave fees open until you hear back.', cta: 'Add my first vendor', text: `Your planner is ready, and you don't need every quote to use it.\n\nPick one vendor you're considering. Enter the price you have and mark it as your estimate. Then flag one fee you still want to ask about.\n\nThat's enough to start. Come back when the vendor replies.\n\nAdd my first vendor:\n${link('/plan/my-plan#vendors')}\n\nOn a new phone or computer? Sign in with the email you used to buy:\n${link('/plan/access')}${foot}` }
    case 'c1': return { subject: "Who's coming to your wedding?", preview: 'One link can fill in the guest list for you.', cta: 'See it with our names', text: `You can chase replies by text, by phone and on sticky notes. Or you can send one link and let your guests fill in the list.\n\nThey tap yes or no and pick a meal. You see the new headcount, who hasn't answered yet, and any allergies.\n\nThe same link tells them where to park, when to be there and what to wear. They never see your budget.\n\nType in your names and look at it before you decide. ${price}\n\nSee it with our names:\n${site('c1', 'try')}${signIn}${foot}` }
    case 'c2': return { subject: 'Two more yeses. Does dinner cost more?', preview: 'Try a sample reply and watch the numbers change.', cta: 'Try a sample reply', text: `Say 96 guests have said yes and dinner is $50 a person. That's $4,800. But your caterer has a $5,000 minimum, so you pay $5,000.\n\nThen two more say yes. That's 98 dinners, or $4,900. You still pay $5,000.\n\nNow say the last 10 people say yes too. That's 108 dinners, and the bill goes up to $5,400, before fees and tax.\n\nYour planner can work that out when you type in a guest count. With our wedding website, the count comes from your guests' own replies. Your budget stays the same until you decide to change it.\n\n${price}\n\nTry a sample reply:\n${site('c2', 'replies')}${signIn}${foot}` }
    case 'c3': return { ...(p.soon ? { subject: 'What if the wedding schedule changes?', preview: 'Give guests one place to check.' } : { subject: 'Before you print your invitations', preview: 'Decide what goes on paper and what can change.' }), cta: 'See it with our names', text: `${p.soon ? `Your invitations may already be out. What happens if the parking or the start of dinner changes now?\n\nIt helps to have one link where guests can always find the latest details.` : `You can't change an invitation after you mail it. But parking, shuttle times and the start of dinner sometimes change.\n\nSo print the things that won't move: your names, the date and the place. Add a QR code that opens your wedding website for everything else.`}\n\nIf a detail changes, you update the website and press Publish. The link stays the same. If the change is a big one, text your guests too.\n\nYou don't need every detail to start. Anything you leave empty stays hidden, and nobody sees the page until you publish it.\n\n${price}\n\nSee it with our names:\n${site('c3', 'try')}${signIn}${foot}` }
    case 'r2': return { subject: 'Still deciding about the wedding website?', preview: 'Try it with your names first, or reply with a question.', cta: 'Try it with our names', text: `You started to buy the wedding website and stopped. That's fine. If you're still deciding, try this part first.\n\nType in your names, pick a design and send a practice RSVP. It's free to try, and nothing goes to your guests.\n\n${price} ${WEBSITE_REFUND}\n\nHave a question first? Reply to this email and we'll answer it.\n\nTry it with our names:\n${site('r2', 'try')}${signIn}${foot}` }
    case 'news': return { subject: 'New: a wedding website that counts your RSVPs', preview: 'Text one link and watch the replies come in.', cta: 'See it with our names', text: `We've added something since you asked us for your wedding budget.\n\nIt's a wedding website for your guests. You text one link. They find the time, the place and the parking, then tap yes or no and pick a meal.\n\nYou get one guest list with the headcount, the meals and who still hasn't answered. You can also see what each reply could do to your costs.\n\nType in your names and look at it before you decide. ${price}\n\nSee it with our names:\n${site('news', 'try')}${foot}` }
    case 'w1': return p.started
      ? { subject: 'Three things to check before you share your link', preview: 'Nobody can see your website until you publish it.', cta: 'Check our website', text: `Your wedding website is saved, and it's still private. Before you publish it, open the Website tab on your phone and tap "See it as a guest."\n\n1. Can you find the date, the time and the place right away?\n2. If you added an address, does the directions link go to the right spot?\n3. Send a practice RSVP. It won't count as a real reply.\n\nIf it all looks right, press Publish. Then text each household their link from the Guests tab.\n\nCheck our website:\n${link('/plan/my-plan#website')}\n\nOn a new phone or computer? Sign in with the email you used to buy:\n${link('/plan/access?next=/plan/my-plan')}${foot}` }
      : { subject: 'Your wedding website starts with two names', preview: 'You can leave the rest for later.', cta: 'Start our website', text: `Your wedding website is paid for and waiting. You don't need every detail to begin.\n\nType in your two names and pick a design. Add the date if you know it.\n\nThat's enough for today. Anything you leave empty stays hidden, and nobody sees the page until you publish it.\n\nStart our website:\n${link('/plan/my-plan#website')}\n\nOn a new phone or computer? Sign in with the email you used to buy:\n${link('/plan/access?next=/plan/my-plan')}${foot}` }
  }
}

/** Sends queued mail. A row is claimed first, and the provider gets a stable idempotency key, so a
 *  crash or a second worker cannot send the same message twice. */
export type Check = (m: Row) => Promise<'send' | 'wait' | 'stop'>
/** Sales emails need `check`. Without it they stay in the queue. */
export async function drainMail(db: Db, c: Config, limit = 20, only?: string, check?: Check): Promise<{ sent: number; failed: number; held: number }> {
  const out = { sent: 0, failed: 0, held: 0 }
  if (!c.mailKey || !c.mailFrom) {
    out.held = Number((await db.query(`select count(*) n from plan_mail where status='queued'`)).rows[0].n)
    return out
  }
  const claimed = await db.query(
    `update plan_mail set status='sending', attempts=attempts+1 where id in (
       select id from plan_mail where status in ('queued','retry') and attempts<5 and ($2::text is null or dedupe=$2) and (not commercial or $3) order by id limit $1 for update skip locked) returning *`, [limit, only ?? null, !!check])
  for (const m of claimed.rows) {
    if (m.commercial) {
      const ok = await check!(m).catch(() => 'wait' as const)
      if (ok !== 'send') { await db.query(`update plan_mail set status=$2, attempts=attempts-1, payload=case when $2='canceled' then null else payload end where id=$1`, [m.id, ok === 'stop' ? 'canceled' : 'queued']); continue }
    }
    try {
      const { preview, cta, ...body } = render(m.template, m.payload ?? {}, c)
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${c.mailKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `plan-mail-${m.id}` },
        body: JSON.stringify({ from: c.mailFrom, to: [m.to_email], reply_to: c.replyTo, ...body, html: body.html ?? mailHtml({ ...body, preview, cta }, c.origin),
          ...(m.commercial ? { headers: { 'List-Unsubscribe': `<${c.origin}/api/plan/unsubscribe?t=${m.payload.unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : {}) }),
      })
      if (!r.ok) throw new Error(`mail provider returned ${r.status}`)
      const id = ((await r.json().catch(() => ({}))) as { id?: unknown }).id
      await db.query(`update plan_mail set status='sent', sent_at=now(), payload=null, last_error=null, provider_id=$2 where id=$1`, [m.id, typeof id === 'string' ? id : null])
      out.sent++
    } catch (e) {
      await db.query(`update plan_mail set status=case when attempts>=5 then 'failed' else 'retry' end, last_error=$2 where id=$1`, [m.id, String((e as Error).message).slice(0, 200)])
      await db.query(`insert into plan_events(dedupe,name,order_id) values($1,'delivery_failure',$2) on conflict do nothing`, [`mailfail:${m.id}`, m.order_id])
      out.failed++
    }
  }
  return out
}
