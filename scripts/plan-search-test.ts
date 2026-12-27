// Runs the real low-cost vendor search for one town and prints every price with its page. Costs a few cents. Saves nothing.
// node --env-file=<env> --import tsx scripts/plan-search-test.ts Springfield KY djs photographers
import { execFile } from 'node:child_process'
import { localFinder, tregLookup, type Lookup } from '../server/plan/localsearch.js'
import { budgetRow, isPick, vendorCost } from '../src/plan/budget.js'

// With no site key set, it goes through the treg program signed in on this PC.
const program: Lookup = (id, body) => new Promise((ok, no) => {
  const p = execFile('treg', ['--json', 'call', id, '-H', 'X-Treg-Route-Max-Cost: 0.005', '--data', JSON.stringify(body)], { maxBuffer: 3e7, timeout: 60_000 }, (e, out) => { try { const d = JSON.parse(out); if (e || d._treg?.http_status >= 400) throw e ?? new Error(`treg ${d._treg.http_status}`); ok({ data: d.result, usd: (d._treg?.charged_micro ?? 0) / 1e6 }) } catch (x) { no(new Error(String(x).slice(0, 200))) } })
  p.stdin?.end()
})
const [town, state, ...cats] = process.argv.slice(2), t0 = Date.now()
const find = localFinder((process.env.PLAN_ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY || '').trim(), process.env.PLAN_TREG_TOKEN ? tregLookup(process.env.PLAN_TREG_TOKEN.trim()) : program)
let all = 0
await Promise.all(cats.filter(isPick).map(async (category) => {
  let usd = 0
  try {
    const v = await find({ town, state, category, signal: AbortSignal.timeout(270_000), onSpend: (n) => { usd += n } }), r = budgetRow(v, 100)
    console.log(`\n== ${town} ${category} | ${Math.round((Date.now() - t0) / 1000)}s | $${usd.toFixed(4)} | ${r ? `average $${r.mean}, ${r.priced} priced` : 'no prices'}\n` + v.map((x) => `  ${x.name} | ${x.town} ${x.state} | ${x.price} | ${x.low}-${x.high} ${x.unit} | ${x.covers} | ${x.phone} | ${x.pricePage ?? x.website}`).join('\n'))
    if (process.argv.includes('--more')) { // the buyer's second search, for lower prices
      const low = (xs: typeof v) => Math.min(...xs.map((x) => vendorCost(x, 100) ?? Infinity)), n = await find({ town, state, category, signal: AbortSignal.timeout(270_000), onSpend: (u) => { usd += u }, skip: v.map((x) => x.website) })
      console.log(`\n== ${town} ${category} SECOND | $${usd.toFixed(4)} for both | ${n.length} new, lowest $${low(n)} against $${low(v)}\n` + n.map((x) => `  ${x.name} | ${x.town} ${x.state} | ${x.price} | ${x.low}-${x.high} ${x.unit} | ${x.pricePage}`).join('\n'))
    }
  } catch (e) { console.log(`\n== ${town} ${category} FAILED $${usd.toFixed(4)}`, String((e as Error).message).slice(0, 300)) }
  all += usd
}))
console.log(`\n${town}: total $${all.toFixed(4)}, ${Math.round((Date.now() - t0) / 1000)}s`)
process.exit(0)
