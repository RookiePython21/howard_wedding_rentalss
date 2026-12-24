// Free, plain page reader: opens a vendor's own home, contact, price and menu pages, plus price PDFs.
import { extractText, getDocumentProxy } from 'unpdf'

export const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return '' } }
export const pageKey = (u: string) => u.replace(/^https?:\/\/(www\.)?/, '').replace(/[#?].*$/, '').replace(/\/$/, '')
/** Links come from web pages, so only ordinary public web addresses may be opened. */
export function publicUrl(u: string): boolean {
  try {
    const x = new URL(u), h = x.hostname
    return /^https?:$/.test(x.protocol) && !x.port && !x.username && /^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/i.test(h) && !/(^|\.)(localhost|local|internal|localdomain|home|lan)$/i.test(h)
  } catch { return false }
}
const UA = 'Mozilla/5.0 (compatible; WeddingListBot/1.0)'
const PRICEY = /pric|rate|cost|menu|cater|packag|collection|detail|faq|invest|dinner|reception|fee|rental|wedding|service|book/i, CONTACT = /contact|touch|about/i
const chr = (n: number) => { try { return String.fromCodePoint(n) } catch { return ' ' } }
const decode = (s: string) => s.replace(/&#(\d+);/g, (_, n) => chr(+n)).replace(/&#x([\da-f]+);/gi, (_, n) => chr(parseInt(n, 16))).replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&(rsquo|lsquo|apos);/g, "'").replace(/&(ndash|mdash);/g, '-')

async function get(url: string, max: number): Promise<{ url: string; type: string; body: Buffer }> {
  const signal = AbortSignal.timeout(9000)
  for (let hop = 0; hop < 5; hop++) {
    if (!publicUrl(url)) throw new Error('address not allowed')
    const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/pdf' }, signal, redirect: 'manual' })
    const next = r.headers.get('location')
    if (r.status >= 300 && r.status < 400 && next) { await r.body?.cancel(); url = new URL(next, url).href; continue }
    if (!r.ok || !r.body) throw new Error(String(r.status))
    const parts: Uint8Array[] = []; let size = 0
    for await (const p of r.body as unknown as AsyncIterable<Uint8Array>) { size += p.length; if (size > max) throw new Error('too large'); parts.push(p) }
    return { url, type: r.headers.get('content-type') ?? '', body: Buffer.concat(parts) }
  }
  throw new Error('too many redirects')
}

export interface Pdf { url: string; text: string; b64: string }
export async function crawl(site: string, seeds: string[] = []) {
  const pages: Record<string, string> = {}, pdfLinks = new Map<string, number>(), seen = new Set<string>(), h = host(site)
  const queue: [string, number][] = [...new Set([site, ...seeds.filter((u) => host(u) === h && !/\.pdf/i.test(u))])].map((u) => [u, 9])
  const t0 = Date.now()
  for (let n = 0; n < 14 && queue.length && Date.now() - t0 < 20_000;) {
    queue.sort((a, b) => b[1] - a[1])
    const batch = queue.splice(0, 4).filter(([u]) => !seen.has(pageKey(u)) && seen.add(pageKey(u))); n += batch.length
    await Promise.all(batch.map(async ([u]) => {
      try {
        const r = await get(u, 4e6); if (!/html/.test(r.type)) return
        const html = r.body.toString('utf8')
        const links = [...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map((m) => { try { return [new URL(decode(m[1]), r.url).href.split('#')[0], m[2].replace(/<[^>]+>/g, ' ')] } catch { return ['', ''] } })
        const alts = [...html.matchAll(/<img\b[^>]*alt=["']([^"']{12,400})["']/gi)].map((m) => decode(m[1])).filter((a) => /\$\s?\d/.test(a)).map((a) => `[image: ${a}]`)
        const tels = [...html.matchAll(/href=["']tel:([^"']+)/gi)].map((m) => `[tel link: ${m[1].replace(/%20/g, ' ')}]`)
        pages[r.url] = decode(html.replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() + ' ' + [...new Set([...tels, ...alts])].join(' ')
        for (const [l, t] of links) {
          if (/\.pdf(\?|$)/i.test(l)) { if (!/contract|waiver|cookie|breakfast/i.test(l + t)) pdfLinks.set(l, /pric|menu|rate|wedding|packag|update|fee/i.test(l + t) ? 2 : 1); continue }
          if (host(l) !== h || seen.has(pageKey(l)) || /\.(jpe?g|png|webp|gif|zip)|login|cart|gallery|blog|tag\//i.test(l)) continue
          const s = (/pric|rate|packag|invest|detail|fee/i.test(l + t) ? 5 : PRICEY.test(l + t) ? 3 : 0) + (CONTACT.test(l + t) ? 2.5 : 0); if (s) queue.push([l, s])
        }
      } catch { /* page would not load */ }
    }))
  }
  const pdfs: Pdf[] = []
  const wanted = [...pdfLinks, ...seeds.filter((u) => /\.pdf/i.test(u)).map((u): [string, number] => [u, 3])].sort((a, b) => b[1] - a[1]).slice(0, 2)
  for (const [url] of wanted) try {
    if (pdfs.some((p) => pageKey(p.url) === pageKey(url))) continue
    const { body } = await get(url, 5e6); if (body.subarray(0, 4).toString() !== '%PDF') continue
    const doc = await getDocumentProxy(new Uint8Array(body)); if (doc.numPages > 14) continue
    pdfs.push({ url, text: (await extractText(doc, { mergePages: true })).text.replace(/\s+/g, ' '), b64: body.toString('base64') })
  } catch { /* skip */ }
  return { pages, pdfs }
}
