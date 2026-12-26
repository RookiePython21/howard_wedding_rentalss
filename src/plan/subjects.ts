// The subject line test. Each sales email has two subjects, worded like a question someone asks a group. The email under
// both is the same, and its first line answers either one. No invented people or events.
export type Arm = 'a' | 'b'
export const SUBJECTS = {
  t1: ['Does anyone know if 10 more guests will raise the catering bill?', 'Can someone explain how catering minimums work?'],
  t2: ['Has anyone picked the cheaper venue and ended up paying more?', 'Can someone help me compare two venues?'],
  't2-catering': ['Has anyone picked the cheaper caterer and ended up paying more?', 'Can someone help me compare two caterers?'],
  t3: ["What does everyone's venue charge if the wedding runs late?", 'What should I ask before I pay a wedding deposit?'],
  r1: ['Is anyone using a planner to keep track of wedding costs?', "What's the best way to keep track of wedding costs?"],
  a1: ["Where does everyone start when they don't have all their quotes?", 'Can I start planning with only one quote?'],
  c1: ['How is everyone keeping track of RSVPs?', "What do I do about guests who won't RSVP?"],
  c2: ["Did anyone's dinner bill go up after two more people said yes?", 'Why would dinner cost the same with two more guests?'],
  c3: ['Is everyone putting parking details on their invitations?', 'What should I leave off our wedding invitations?'],
  'c3-soon': ['How is everyone telling guests about last-minute changes?', 'What do I do if plans change after the invitations go out?'],
  r2: ['Is anyone using a wedding website for their RSVPs?', "What's the best way to collect wedding RSVPs?"],
  w1: ['Did everyone check their wedding website on a phone first?', 'What should I check before I share our wedding website?'],
  'w1-new': ['What does everyone put on their wedding website first?', 'What do I need to start a wedding website?'],
  news: ['Does anyone have an easier way to get RSVPs back?', 'How do I get people to RSVP without chasing them?'],
} as const satisfies Record<string, readonly [string, string]>
export type TestId = keyof typeof SUBJECTS
/** Which pair an email uses. Some emails have two versions of the body, and each has its own pair. */
export function testOf(template: string, p: Record<string, unknown>): TestId | null {
  const id = template === 't2' && !p.venue ? 't2-catering' : template === 'c3' && p.soon ? 'c3-soon' : template === 'w1' && !p.started ? 'w1-new' : template
  return id in SUBJECTS ? (id as TestId) : null
}
