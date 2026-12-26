// The wedding website: its data, the guest list and every count it shows. Isomorphic: the page, the server and the tests
// use this file. Guests only ever see SiteContent. Nothing from the planner is in it.
import { cleanDate, daysBetween, guestMath, longDate, type Workspace } from './workspace.js'

export type Theme = 'garden' | 'classic' | 'modern'
export const THEMES: Record<Theme, [string, string]> = { garden: ['Garden', 'Soft greens and leaves'], classic: ['Classic', 'Ivory and gold'], modern: ['Modern', 'Clean, black and white'] }
export interface SiteContent {
  a: string; b: string; date: string; time: string; place: string; address: string; /** Show the address only to guests who said yes. */ hideAddress: boolean
  theme: Theme; photo: string; notice: string; welcome: string; story: string; schedule: { time: string; label: string }[]
  dress: string; parking: string; hotels: string; registry: { label: string; url: string }[]; faq: { q: string; a: string }[]
  deadline: string; meals: string[]; askDiet: boolean
}
export const blankSite = (o: Partial<SiteContent> = {}): SiteContent => ({ a: '', b: '', date: '', time: '', place: '', address: '', hideAddress: false, theme: 'garden', photo: '', notice: '', welcome: '', story: '', schedule: [], dress: '', parking: '', hotels: '', registry: [], faq: [], deadline: '', meals: [], askDiet: true, ...o })
export type Reply = 'yes' | 'no' | null
export interface Person { id: string; name: string; /** Came as someone's plus-one. */ plus: boolean; reply: Reply; meal: string; diet: string }
export interface Household { id: string; label: string; plusMax: number; rev: number; textedAt: string | null; repliedAt: string | null; code: string; people: Person[] }
export const SITE_MAX = { households: 500, people: 1000, perHousehold: 20, plus: 6, meals: 8 }
export const HOST_MONTHS = 18

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
export const line = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').slice(0, n) : '') // eslint-disable-line no-control-regex
const long = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').slice(0, n) : '') // eslint-disable-line no-control-regex
export const webUrl = (v: unknown) => { const s = line(v, 500).trim(); return /^https?:\/\/[^\s"<>]+\.[^\s"<>]+$/i.test(s) ? s : /^[\w-]+(\.[\w-]+)+(\/[^\s"<>]*)?$/.test(s) ? `https://${s}` : '' }
const clock = (v: unknown) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : '')
const list = (v: unknown, n: number) => (Array.isArray(v) ? v.slice(0, n) : [])
/** Rebuilt field by field, so nothing unexpected is ever saved or shown to guests. */
export function parseSite(v: unknown): SiteContent {
  const o = obj(v)
  return { a: line(o.a, 60), b: line(o.b, 60), date: cleanDate(o.date), time: clock(o.time), place: line(o.place, 120), address: line(o.address, 200), hideAddress: o.hideAddress === true,
    theme: Object.keys(THEMES).includes(o.theme as string) ? (o.theme as Theme) : 'garden', photo: typeof o.photo === 'string' && /^[\w-]{1,40}$/.test(o.photo) ? o.photo : '', notice: long(o.notice, 300), welcome: long(o.welcome, 1000), story: long(o.story, 4000),
    schedule: list(o.schedule, 20).map(obj).map((s) => ({ time: clock(s.time), label: line(s.label, 120) })), dress: long(o.dress, 500), parking: long(o.parking, 1000), hotels: long(o.hotels, 2000),
    registry: list(o.registry, 12).map(obj).map((r) => ({ label: line(r.label, 60), url: line(r.url, 500) })), faq: list(o.faq, 20).map(obj).map((f) => ({ q: line(f.q, 200), a: long(f.a, 1000) })),
    deadline: cleanDate(o.deadline), meals: [...new Set(list(o.meals, SITE_MAX.meals).map((m) => line(m, 60).trim()).filter(Boolean))], askDiet: o.askDiet !== false }
}
export const coupleName = (c: Pick<SiteContent, 'a' | 'b'>) => [c.a.trim(), c.b.trim()].filter(Boolean).join(' & ') || 'Our wedding'
export const slugFor = (a: string, b: string) => [a, b].map((s) => plainText(s).split(' ')[0]).filter(Boolean).join('-and-').replace(/[^a-z0-9-]/g, '').slice(0, 44)
export const cleanSlug = (v: unknown) => { const s = typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/-{2,}/g, '-') : ''; return /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(s) ? s : null }
export const clockText = (t: string) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
/** Dates with no zone. A deadline stays open until that day has ended everywhere in the United States. */
export const isClosed = (c: Pick<SiteContent, 'deadline' | 'date'>, now = new Date()) => { const d = now.toLocaleDateString('en-CA', { timeZone: 'Pacific/Honolulu' }); return (!!c.deadline && d > c.deadline) || (!!c.date && d > c.date) }
export const hostedUntil = (from: Date) => { const d = new Date(from), day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + HOST_MONTHS); d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())); return d }

// ---- Names and the pasted guest list -----------------------------------------------------------
const plainText = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’'`.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const TITLE = /^(mr|mrs|ms|miss|mx|dr|rev|pastor)\.?(\s+|$)/i
/** Two spellings of one name match: capitals, accents, periods and titles do not count. */
export const nameKey = (s: string) => { let t = s.trim(); while (TITLE.test(t)) t = t.replace(TITLE, ''); return plainText(t).replace(/ (jr|sr|ii|iii|iv)$/, '') }
export interface NewHousehold { label: string; plusMax: number; people: string[] }
export function labelFor(people: string[]): string {
  if (!people.length) return ''
  if (people.length === 1) return people[0]
  const last = people.map((p) => (p.includes(' ') ? p.split(' ').at(-1)! : '')), one = last[0] && last.every((l) => l === last[0]) ? last[0] : ''
  if (people.length === 2) return one ? `${people[0].split(' ').slice(0, -1).join(' ')} & ${people[1]}` : people.join(' & ')
  return one ? `The ${one} family` : `${people[0]} + ${people.length - 1}`
}
/** One household per line: "John and Jane Smith", "Emma Jones +1", "The Garcias: Ana Garcia, Luis Garcia". */
export function parseGuestText(text: string): { households: NewHousehold[]; warnings: string[] } {
  const households: NewHousehold[] = [], warnings: string[] = []
  for (const raw of text.split(/\r?\n/).slice(0, SITE_MAX.households)) {
    let s = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\t+/g, ', ').trim(), label = '', plusMax = 0
    if (!s) continue
    const m = /^([^:]{1,60}):\s*(.+)$/.exec(s); if (m) { label = m[1].trim(); s = m[2] }
    s = s.replace(/\(?\+\s*(\d)\)?/g, (_, n) => { plusMax += Number(n); return ' ' }).replace(/(?:(?:,|&|\band\b|\+)\s*\(?\b(?:a )?guest\b\)?|(?:,|&|\band\b|\+)?\s*\(?\bplus[ -]one\b\)?)/gi, () => { plusMax++; return ' ' })
    const parts = s.split(/\s*(?:,|;|&|\+|\band\b)\s*/i).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean), people: string[] = []
    for (let p of parts) { while (TITLE.test(p)) p = p.replace(TITLE, ''); if (p) people.push(line(p, 80)); else plusMax++ } // "Mr. and Mrs. Bob Jones" names one person
    const surname = (i: number) => { const f = (p?: string) => (p && /\s/.test(p) && !/\bfamily$/i.test(p) ? p.split(' ').at(-1)! : ''); for (let k = i + 1; k < people.length; k++) if (f(people[k])) return f(people[k]); for (let k = i - 1; k >= 0; k--) if (f(people[k])) return f(people[k]); return '' }
    const full = people.map((p, i) => (/\s/.test(p) ? p : [p, surname(i)].filter(Boolean).join(' '))).slice(0, SITE_MAX.perHousehold)
    if (!full.length) { warnings.push(`“${raw.trim().slice(0, 60)}” has no name in it, so we left it out.`); continue }
    for (const p of full) if (/\bfamily$/i.test(p) || !/\s/.test(p)) warnings.push(`“${p}” is not a full name. That guest will need your text link to reply.`)
    households.push({ label: line(label || labelFor(full), 80), plusMax: Math.min(SITE_MAX.plus, plusMax), people: full })
  }
  return { households, warnings }
}
export const repeats = (fresh: NewHousehold[], old: Household[]) => { const seen = new Set(old.flatMap((h) => h.people.map((p) => nameKey(p.name)))), out: string[] = []; for (const p of fresh.flatMap((h) => h.people)) { const k = nameKey(p); if (seen.has(k)) out.push(p); seen.add(k) } return [...new Set(out)] }

// ---- Counts ------------------------------------------------------------------------------------
export function countReplies(hs: Household[], meals: string[] = []) {
  const all = hs.flatMap((h) => h.people), yes = all.filter((p) => p.reply === 'yes'), waiting = all.filter((p) => p.reply === null)
  const names = [...new Set([...meals, ...yes.map((p) => p.meal).filter(Boolean)])]
  return { invited: all.length, yes: yes.length, no: all.filter((p) => p.reply === 'no').length, waiting: waiting.length, /** Plus-ones nobody has claimed or turned down yet. */ plusOpen: hs.filter((h) => !h.repliedAt).reduce((s, h) => s + h.plusMax, 0),
    meals: names.map((m) => [m, yes.filter((p) => p.meal === m).length] as [string, number]), noMeal: yes.filter((p) => !p.meal).length, diets: yes.filter((p) => p.diet).map((p) => ({ name: p.name, diet: p.diet, meal: p.meal })), households: hs.length, silent: hs.filter((h) => h.people.some((p) => p.reply === null)) }
}
/** Cells that start with these signs run as formulas in Excel, and guests type some of these cells. */
const cell = (v: string | number) => { let s = String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
export const csv = (rows: (string | number)[][]) => '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n')
const SAID = { yes: 'Yes', no: 'No' }
export const guestCsv = (hs: Household[]) => csv([['Name', 'RSVP', 'Meal', 'Diet or allergy', 'Household', 'Plus one'], ...hs.flatMap((h) => h.people.map((p) => [p.name, p.reply ? SAID[p.reply] : 'Pending', p.meal, p.diet, h.label, p.plus ? 'Is a plus one' : '']))])

export const inviteText = (c: SiteContent, link: string, again = false) => (again
  ? `Hi! We are finalizing the guest count for ${coupleName(c)}’s wedding${c.date ? ` on ${longDate(c.date)}` : ''}. Could you let us know if you can make it?${c.deadline ? ` We need replies by ${longDate(c.deadline)}.` : ''} ${link}`
  : `You’re invited! ${coupleName(c)}${c.date ? `, ${longDate(c.date)}` : ''}. The details and your RSVP are here: ${link}`)

// ---- What to do next ---------------------------------------------------------------------------
export interface SiteState { published: boolean; content: SiteContent; households: Household[] }
export type Go = 'guests' | 'website' | 'budget' | 'vendors' | 'payments' | 'timeline' | 'messages' | 'seating'
export interface Step { title: string; text: string; go: Go; button: string }
/** One thing at a time, chosen by how far along they are and how close the day is. */
export function nextStep(w: Workspace, site: SiteState | null | undefined, today: string): Step {
  const date = site?.content.date || w.date, days = date ? daysBetween(today, date) : null, n = site ? countReplies(site.households) : null
  const venue = w.options.some((o) => o.cat === 'venues' && o.status === 'booked') || !!w.edits['book-venues']?.done
  if (days !== null && days < 0) return { title: 'Congratulations!', text: 'Download your guest list for thank-you notes.', go: site ? 'guests' : 'payments', button: site ? 'Open my guest list' : 'Check my payments' }
  if (days !== null && days <= 7) return { title: `${days === 0 ? 'Today is the day' : days === 1 ? 'One day to go' : `${days} days to go`}`, text: 'Check who still needs to be paid and what is left to do.', go: 'timeline', button: 'See what is left' }
  if (site) {
    if (!site.content.a.trim() || !site.content.b.trim()) return { title: 'Add your names', text: 'Your website starts with who is getting married.', go: 'website', button: 'Set up our website' }
    if (!n!.invited) return { title: 'Add your guest list', text: 'Paste it in, one household on each line. You can add more any time.', go: 'guests', button: 'Add guests' }
    if (!site.published) return { title: 'Your website is ready to check', text: 'Look at it the way a guest will. Nobody can see it until you publish.', go: 'website', button: 'Check and publish' }
    const unsent = site.households.filter((h) => !h.textedAt && !h.repliedAt).length
    if (days !== null && days <= 21 && !n!.waiting) return { title: `${n!.yes} guests are coming`, text: 'Everyone has replied. Send your caterer the final count and make the seating chart.', go: 'guests', button: 'Get my final counts' }
    if (site.content.deadline && today > site.content.deadline && n!.waiting) return { title: `${n!.waiting} ${n!.waiting === 1 ? 'guest has' : 'guests have'} not replied`, text: 'Your RSVP date has passed. Text them, or mark a reply yourself.', go: 'guests', button: 'See who is left' }
    if (unsent) return { title: `${unsent} ${unsent === 1 ? 'household has' : 'households have'} not been invited by text`, text: 'Tap Text beside each one. Sending paper invitations? Print the QR code instead.', go: 'guests', button: 'Invite guests' }
    if (n!.yes && Math.abs(n!.yes - w.guests) >= 5) return { title: `${n!.yes} yes so far. Your budget says ${w.guests}`, text: 'See what the new count does to your total before you change anything.', go: 'guests', button: 'Check the cost' }
    if (n!.waiting) return { title: `${n!.yes} yes, ${n!.waiting} still to answer`, text: 'New replies show up here on their own.', go: 'guests', button: 'See replies' }
  }
  if (!w.date) return { title: 'Set your wedding date', text: 'A guess is fine. Your timeline builds itself from it.', go: 'budget', button: 'Add the date' }
  if (!venue) return { title: 'Choose your venue first', text: 'The date, the guest count and most other prices follow from it.', go: 'vendors', button: 'Compare venues' }
  return { title: 'Book the next vendor', text: 'Your timeline shows who books up first.', go: 'timeline', button: 'See my timeline' }
}
/** What the replies would do to the budget. Nothing changes until the couple says so. */
export const replyCost = (w: Workspace, hs: Household[]) => { const n = countReplies(hs), most = n.yes + n.waiting + n.plusOpen; return { yes: n.yes, most, now: guestMath(w, w.guests).now, ifYes: guestMath(w, n.yes).then, ifMost: guestMath(w, most).then } }

// ---- The free seating chart --------------------------------------------------------------------
interface Seat { id: string; name: string; rsvpStatus: 'Yes' | 'No' | 'Pending'; tableId: string | null }
/** Adds everyone who said yes. Guests already in the chart keep their table, even if they have since said no: the couple decides. */
export function mergeSeating<G extends Seat>(old: G[], hs: Household[], make: (p: Person, h: Household) => G): { guests: G[]; added: number; stillSeated: string[] } {
  const guests = [...old], used = new Set<number>(); let added = 0; const stillSeated: string[] = []
  const all = hs.flatMap((h) => h.people.map((p) => ({ p, h })))
  const at = new Map(all.map(({ p }) => { const i = guests.findIndex((g) => g.id === `rsvp-${p.id}`); if (i >= 0) used.add(i); return [p.id, i] }))
  for (const { p, h } of all) {
    let i = at.get(p.id)!; if (i < 0) { i = guests.findIndex((g, k) => !used.has(k) && nameKey(g.name) === nameKey(p.name)); if (i >= 0) used.add(i) }
    const rsvpStatus = p.reply === 'yes' ? 'Yes' as const : p.reply === 'no' ? 'No' as const : 'Pending' as const
    if (i >= 0) { guests[i] = { ...guests[i], rsvpStatus }; if (p.reply === 'no' && guests[i].tableId) stillSeated.push(p.name) } else if (p.reply === 'yes') { guests.push({ ...make(p, h), id: `rsvp-${p.id}`, name: p.name, rsvpStatus, tableId: null }); added++ }
  }
  return { guests, added, stillSeated }
}
