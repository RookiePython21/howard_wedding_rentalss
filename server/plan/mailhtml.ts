// Turns the plain-text messages into branded HTML. The text version always goes out with it.
// Email apps ignore style sheets, so every style is inline. Pictures come from the live site.
const INK = '#2c1f0e', GOLD = '#c9a96e', LINK = '#7d5a1f', SERIF = "'Playfair Display',Georgia,'Times New Roman',serif", SANS = 'Raleway,Arial,Helvetica,sans-serif'
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const LABELS: [RegExp, string][] = [[/^https?:\/\/[^/]+\/plan\/my-plan/, 'Open my wedding plan'], [/\/plan\/order/, 'Open my files'], [/\/plan\/access#/, 'Sign in and open my files'], [/\/plan\/access/, 'Send me a sign-in link'], [/\/plan\/results/, 'Open my report'], [/\/plan\/venues/, 'See the venue kit'], [/\/plan\/planner/, 'See the planner'], [/\/plan\/handoff/, 'See the handoff pack'], [/\/plan\/cost/, 'Get a free budget']]
const URL_AT_END = /^([\s\S]*?)\s*(https?:\/\/\S+)$/
const button = (url: string, label: string) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:16px 0 4px"><tr><td bgcolor="${GOLD}" style="border-radius:3px"><a href="${esc(url)}" style="display:inline-block;padding:15px 28px;font:bold 16px/20px ${SANS};color:${INK};text-decoration:none">${label}</a></td></tr></table>`

export function mailHtml(m: { subject: string; text: string; preview?: string; cta?: string; /** One clear dot that tells us the email was opened. */ seen?: string }, origin: string): string {
  const parts = m.text.split('\n\n'), foot: string[] = [], body: string[] = []
  parts.forEach((p) => (/^(Need help\?|You're getting planning tips)/.test(p) ? foot : body).push(p))
  const para = (p: string) => {
    if (/^Receipt\n/.test(p)) return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0;background:#faf7ef;border-left:3px solid ${GOLD}"><tr><td style="padding:18px 20px;font:15px/25px ${SANS};color:${INK};word-break:break-word">${p.split('\n').map((l, i) => (i ? esc(l) : `<strong style="font:bold 18px/28px ${SERIF}">${esc(l)}</strong>`)).join('<br>')}</td></tr></table>`
    const u = p.match(URL_AT_END), text = u ? (m.cta && u[1] === `${m.cta}:` ? '' : u[1].replace(/:$/, '.')) : p, main = !!u && !!m.cta && u[1] === `${m.cta}:`, label = u && (main ? m.cta : LABELS.find(([r]) => r.test(u[2]))?.[1])
    const lines = text.split('\n').map((l) => (/^".*"$/.test(l) ? `<span style="display:block;margin-top:10px;padding:16px 18px;background:#faf7ef;border-left:3px solid ${GOLD}">${esc(l)}</span>` : esc(l) + '<br>')).join('').replace(/<br>$/, '')
    return `<div style="padding:7px 0;font:16px/26px ${SANS};color:${INK}">${lines}${u ? (label && m.cta && !main ? `<br><a href="${esc(u[2])}" style="color:${LINK}">${label}</a>` : label ? button(u[2], label) : `<br><a href="${esc(u[2])}" style="color:${LINK}">${esc(u[2])}</a>`) : ''}</div>`
  }
  const small = (p: string) => esc(p).replace(/\n/g, '<br>').replace(/Unsubscribe: (https?:\/\/[^<\s]+)/, `<a href="$1" style="color:#e6cb95">Unsubscribe</a>`)
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.subject)}</title></head>
<body style="margin:0;background:#f5edd8">${m.preview ? `<div style="display:none;max-height:0;overflow:hidden">${esc(m.preview)}${'&#8199;&#847; '.repeat(60)}</div>` : ''}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f5edd8"><tr><td align="center" style="padding:24px 10px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:100%;max-width:600px">
<tr><td align="center" style="padding:20px"><a href="${origin}/"><img src="${origin}/plan/logo.png" width="180" alt="Howard Wedding Rentals" style="display:block;border:0;width:180px;height:auto;font:bold 20px/26px ${SERIF};color:${LINK}"></a></td></tr>
<tr><td><img src="${origin}/plan/photo/email-banner.jpg" width="600" alt="" style="display:block;width:100%;height:auto;border:0"></td></tr>
<tr><td bgcolor="${INK}" style="padding:26px 30px;border-top:3px solid ${GOLD}"><h1 style="margin:0;font:normal 29px/36px ${SERIF};color:#ffffff">${esc(m.subject)}</h1></td></tr>
<tr><td style="padding:22px 30px 34px">${body.map(para).join('\n')}</td></tr>
<tr><td bgcolor="${INK}" style="padding:24px 30px;font:14px/22px ${SANS};color:#e9e2d6">${foot.map(small).join('<br><br>')}</td></tr>
</table></td></tr></table>${m.seen ? `<img src="${esc(m.seen)}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px">` : ''}</body></html>`
}
