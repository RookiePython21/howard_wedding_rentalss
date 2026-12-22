import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { HelmetProvider } from 'react-helmet-async'
import './styles/index.css'
import App from './App'
import { hideSignInToken, preloadPlan } from './plan/PlanEntry'
import { initAnalytics } from './services/analytics'

hideSignInToken() // before analytics can read the address
initAnalytics()

const rootEl = document.getElementById('root')!

const app = (
  <StrictMode>
    <HelmetProvider>
      <App />
    </HelmetProvider>
  </StrictMode>
)

// Pages are prerendered to static HTML at build time, so in production #root is
// already populated and we hydrate it. When the shell is empty (dev server, or a
// route that wasn't prerendered) fall back to a fresh client render.
// Planning pages: replace the prerendered HTML instead of hydrating it. Their live totals mix text and
// numbers, which the saved HTML merges into one text node, so hydration would report a mismatch.
const isPlan = /^\/plan(\/|$)/.test(window.location.pathname)

function mount() {
  if (rootEl.hasChildNodes() && !isPlan) {
    hydrateRoot(rootEl, app)
  } else {
    createRoot(rootEl).render(app)
  }
}

// Planning pages live in their own chunk, which must be ready before the first render.
if (isPlan) preloadPlan().then(mount, mount)
else mount()
