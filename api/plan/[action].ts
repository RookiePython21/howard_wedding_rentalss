import { handle } from '../../server/plan/handlers.js'
import { productionDeps } from '../../server/plan/deps.js'

export const config = { maxDuration: 300 } // town budgets keep searching after the reply is sent

async function run(req: Request): Promise<Response> {
  const deps = productionDeps()
  if (!deps) {
    // Not configured: pages still work, buying is closed, nothing pretends otherwise.
    console.error('plan api: PLAN_* environment variables are missing')
    return new Response(JSON.stringify({ code: 'not_configured', message: 'The planning shop is not open yet.' }), { status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
  }
  return handle(req, deps)
}
export const GET = run
export const POST = run
