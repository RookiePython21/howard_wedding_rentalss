// Catches slips like gmial.com before a budget goes to an address that does not exist. It only ever asks; it never blocks.
const COMMON = ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'aol.com', 'comcast.net', 'bellsouth.net', 'sbcglobal.net', 'verizon.net', 'charter.net']
/** Real mail services that look like a slip of a bigger one. */
const REAL = ['mail.com', 'ymail.com', 'gmx.com', 'email.com', 'live.com', 'msn.com', 'me.com', 'mac.com', 'aim.com', 'att.net', 'cox.net', 'rocketmail.com', 'googlemail.com', 'fastmail.com', 'zoho.com', 'hotmail.co.uk', 'yahoo.ca', 'yahoo.co.uk', 'outlook.fr', 'hotmail.fr']
const ENDINGS: [RegExp, string][] = [[/\.(con|cm|vom|xom|cpm|ocm|cim|comm|coom|come|om|comn)$/, '.com'], [/,com$/, '.com'], [/\.(ner|nte|met)$/, '.net']]

/** One wrong, missing, extra or swapped letter apart. */
function oneOff(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false
  let i = 0; while (i < a.length && a[i] === b[i]) i++
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1)
}
/** The address they probably meant, or null when it looks fine. */
export function meantEmail(raw: string): string | null {
  const m = /^([^\s@]+)@([^\s@]+)$/.exec(raw.trim()); if (!m) return null
  const typed = m[2].toLowerCase(); if (COMMON.includes(typed) || REAL.includes(typed)) return null
  let d = typed; for (const [bad, good] of ENDINGS) if (bad.test(d)) { d = d.replace(bad, good); break }
  if (!COMMON.includes(d) && !REAL.includes(d)) d = COMMON.find((c) => oneOff(d, c)) ?? COMMON.find((c) => d === c.replace('.', '') || d === c.split('.')[0]) ?? d
  return d === typed ? null : `${m[1]}@${d}`
}
