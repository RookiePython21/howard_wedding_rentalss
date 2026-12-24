# Digital planning shop (/plan)

Off by default. With `VITE_PLAN_SHOP` unset, the nav link, the /shop card, the sitemap entries and the legal text are hidden, and the pages are noindex. With `PLAN_*` unset, `/api/plan/*` answers 503 and pages say "Not on sale yet". The free report works either way.

## Set up
1. Create a Postgres database. Put its URL in `PLAN_DATABASE_URL`.
2. Fill in the names from `.env.plan.example`. `PLAN_SIGNING_SECRET` needs 32 or more random characters, `PLAN_ADMIN_TOKEN` 24 or more.
3. `node --env-file=<env> --import tsx scripts/plan-migrate.ts` makes the tables. It never drops anything.
4. `node --env-file=<env> --import tsx scripts/plan-stripe-setup.ts` makes three Stripe products. A live key needs `--live`.
5. Load the paid files with the upload script in the private product folder. Paid files never go in this repo.
6. Stripe webhook: `<origin>/api/plan/webhook`, events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`. Put its secret in `PLAN_STRIPE_WEBHOOK_SECRET`.
7. Set `PLAN_ORIGIN`, then `PLAN_CHECKOUT_ENABLED=yes`. A live key also needs `PLAN_LIVE_APPROVED=yes`.
8. Email: `PLAN_RESEND_API_KEY` and `PLAN_MAIL_FROM` on a verified domain (SPF and DKIM). Follow-up emails also need `PLAN_POSTAL_ADDRESS` and `PLAN_FOLLOWUPS_ENABLED=yes`.

The daily cron job retries mail and catches missed webhooks. Dashboard: `/api/plan/admin` (any user name, password is the admin token). Add spend with `?spend_A1=120.50`.

## Free town budget (/plan/cost)
The couple gives town, state, guests, picks and email. `POST /api/plan/budget` answers at once, then the search runs in the background (60 to 90 seconds a category, 300 second limit) and one email goes out. For each category: the mean of the posted prices, less $1,000 to plus $1,000, never below the cheapest posted price. Per-guest prices are multiplied by the guest count. No posted price means no range. Math is in `src/plan/budget.ts`, search in `server/plan/vendors.ts`.
- Needs `PLAN_ANTHROPIC_API_KEY`, `PLAN_BUDGET_DAILY_USD` (dollar limit for any 24 hours, all visitors) and working email. Without them the page says budgets are not open.
- New tables: run step 3 again before deploying.
- A town and category is searched once every 30 days, then reused. A new search costs about $0.45 to $0.95.
- Over the limit, requests wait. The daily cron job finishes them. Requests are erased after 30 days.
- Try it: `scripts/plan-dev.ts --budget demo` (made-up vendors, free) or `--budget live` (real search, costs money). Emails are written to a folder, not sent.
- Turn off: remove `PLAN_BUDGET_DAILY_USD` and redeploy.

## Switches
| Name | Effect |
|---|---|
| `VITE_PLAN_SHOP=on` | Shows the shop in nav, /shop, sitemap, search and legal pages. Needs a rebuild. |
| `PLAN_CHECKOUT_ENABLED=yes` | Opens checkout. |
| `PLAN_LIVE_APPROVED=yes` | Lets a live Stripe key take payments. |
| `PLAN_TAX_ENABLED=yes` | Stripe Tax. Needs registrations in Stripe first. |
| `VITE_PLAN_EXPERIMENTS` | `result_offer` (kit or planner after the report) or `upgrade_style` (inline or preview). Run one at a time. Off by default. The arm shown is saved with every browser event. |

## Events (first party, `plan_events`)
Browser: `landing_view`, `report_start`, `report_complete`, `report_download`, `sample_open`, `offer_view`, `upgrade_click`. Server: `requested_email`, `marketing_opt_in`, `checkout_start`, `payment_confirmed`, `file_open`, `refund`, `delivery_failure`.
Fields: random session hash, page, product, creative, order ID, order value. Never budgets, guest counts, names or email addresses. DNT and GPC are respected. Meta `Purchase` is sent for live orders only, from browser and server with the order ID as the shared event ID, valued at the amount charged before tax.
Credit rule: the last paid click within seven days before the first order. Upgrades stay with that first order's ad.

## Roll back
1. Fastest: remove `PLAN_CHECKOUT_ENABLED` and redeploy. Buyers keep their files.
2. Hide the shop: unset `VITE_PLAN_SHOP` and redeploy.
3. Code: promote the previous Vercel deployment. The tables are separate from everything else and can stay.
4. Files: run the upload script from the older product folder. Old versions are switched off, not deleted.

## Tests
- `node --import tsx --test tests/plan/*.test.ts` (Stripe faked, real Postgres engine in memory)
- `node --env-file=<env> --import tsx scripts/plan-dev.ts --files <private dist>` starts a local shop, then run the scripts in `tests/plan/browser/`. `purchase.mjs` needs `stripe listen` and refuses anything but a test key.
- `node --import tsx tests/plan/browser/dashboard-shots.mjs <base> <folder>` pictures the dashboard at four sizes and lists clipped text. Add `social` for 4:5, 9:16 and wide pictures of the example wedding.
