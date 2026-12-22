// Loads the planning shop only on /plan pages. No Suspense: these pages are prerendered and hydrated,
// and a Suspense boundary would not match that HTML.
import { useEffect, useState } from 'react'
let token: string | null = null
export function hideSignInToken() {
  if (window.location.pathname.replace(/\/$/, '') !== '/plan/access') return
  token = new URLSearchParams(window.location.hash.slice(1)).get('token')
  if (token) window.history.replaceState(null, '', '/plan/access')
}
export const signInToken = () => token
let Loaded: (() => JSX.Element) | null = null
export const preloadPlan = async () => { Loaded = (await import('./routes')).default }
export default function PlanEntry() {
  const [, redraw] = useState(0); const [failed, setFailed] = useState(false)
  useEffect(() => { if (!Loaded) preloadPlan().then(() => redraw(1), () => setFailed(true)) }, [])
  if (Loaded) return <Loaded />
  return failed ? <p style={{ padding: 40 }}>This page did not load. <button onClick={() => window.location.reload()}>Try again</button></p> : null
}
