# Digital planning shop (/plan)

Off by default. With `VITE_PLAN_SHOP` unset, the nav link, the /shop card, the sitemap entries and the legal text are hidden, and the pages are noindex. With `PLAN_*` unset, `/api/plan/*` answers 503 and pages say "Not on sale yet". The free report works either way.

## Set up
1. Create a Postgres database. Put its URL in `PLAN_DATABASE_URL`.
2. Fill in the names from `.env.plan.example`. `PLAN_SIGNING_SECRET` needs 32 or more random characters, `PLAN_ADMIN_TOKEN` 24 or more.
3. `node --env-file=<env> --import tsx scripts/plan-migrate.ts` makes the tables. It never drops anything.
4. `node --env-file=<env> --import tsx scripts/plan-stripe-setup.ts` makes the four Stripe products. Run it again after adding a tier. A live key needs `--live`.
5. Load the paid files with the upload script in the private product folder. Paid files never go in this repo.
6. Stripe webhook: `<origin>/api/plan/webhook`, events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`. Put its secret in `PLAN_STRIPE_WEBHOOK_SECRET`.
7. Set `PLAN_ORIGIN`, then `PLAN_CHECKOUT_ENABLED=yes`. A live key also needs `PLAN_LIVE_APPROVED=yes`.
8. Email: `PLAN_RESEND_API_KEY` and `PLAN_MAIL_FROM` on a verified domain (SPF and DKIM). Follow-up emails also need `PLAN_POSTAL_ADDRESS` and `PLAN_FOLLOWUPS_ENABLED=yes`.

The scheduled job retries mail and catches missed webhooks. It runs hourly on Vercel from 14:00 to 23:00 UTC (one daily timer per hour, 8 AM to 5 PM Central in winter), every 15 minutes from GitHub Actions when GitHub starts it, which is often late, and at most every 10 minutes when someone opens a planning page. Dashboard: `/api/plan/admin` (any user name, password is the admin token). Type in spend by hand with `?spend_A1=120.50`.

## CAC and days to sale
- `plan_leads` keeps one row per signup for good: when, and which ad or link brought them. The first source wins. `plan_orders.lead_id` ties an order to that signup, through the paying email, the email link they clicked, this browser, or the budget link. `first_touch` is what found them, `attribution` is the last click before paying.
- `plan_ad_spend` holds Meta spend per ad per day. The scheduled job reads it at most every 3 hours when `PLAN_META_ADS_TOKEN` (ads_read) and `PLAN_META_AD_ACCOUNT` are set. Only campaigns with "Planning Shop" in the name count, so keep that in the name. Every ad link needs `utm_medium=paid_social` and its own `utm_content`.
- Numbers: the dashboard, or `scripts/plan-metrics.ts` (`--sync-spend` reads Meta first). Math is in `server/plan/metrics.ts`. Orders and signups from our own addresses are left out.
- First time: run `plan-migrate.ts` before deploying, then `scripts/plan-leads-backfill.ts` (dry run) and again with `--go` after.

## Free town budget (/plan/cost)
The couple gives town, state, guests, picks and email. `POST /api/plan/budget` answers at once, then the search runs in the background (60 to 90 seconds a category, 300 second limit) and one email goes out. For each category: the mean of the posted prices, less $1,000 to plus $1,000, never below the cheapest posted price. Per-guest prices are multiplied by the guest count. No posted price means no range. Math is in `src/plan/budget.ts`, search in `server/plan/vendors.ts`.
- Needs `PLAN_ANTHROPIC_API_KEY`, `PLAN_BUDGET_DAILY_USD` (dollar limit for any 24 hours, all visitors) and working email. Without them the page says budgets are not open.
- New tables: run step 3 again before deploying.
- A town and category is searched once every 30 days, then reused. With `PLAN_TREG_TOKEN` set, a new search costs about 3 to 4 cents (`server/plan/localsearch.ts`: Google Maps and web results through treg, our own page reader, Claude Haiku picks and double-checks). Without it, Claude searches by itself (`vendors.ts`) for about $0.45 to $1. Try one town: `scripts/plan-search-test.ts`.
- Over the limit, requests wait. The daily cron job finishes them. Requests are erased after 30 days.
- Try it: `scripts/plan-dev.ts --budget demo` (made-up vendors, free) or `--budget live` (real search, costs money). Emails are written to a folder, not sent.
- Turn off: remove `PLAN_BUDGET_DAILY_USD` and redeploy.

## $27 wedding plan (/plan/budget-planner, /plan/my-plan)
"Your Wedding, Built to Your Budget" (new offer 2026-12-27, same price). One local vendor picked for each thing, inside the couple's number, with backups, a second search for lower prices and an email to each vendor. It opens on the "My wedding" tab. The other tabs are the planner that was sold before.
- **Who sees a price (changed 2026-12-27).** `src/plan/build.ts` works out `fits`, `short`, `nobudget` or `thin` from the free search. `fits` and `short` show the $27 button (`sells()` in `gets.ts`). `short` puts the total and the gap in the headline and says we can't promise it closes. `thin` is never sold. `nobudget` only happens for signups from before the budget was required. The paid plan runs the same code on the same vendors, so the totals match.
- **The offer shows the moment she asks (2026-12-27).** Most people leave during the search, so `/plan/cost` puts the $27 offer and its button up at once (`sayWait`, `sellsEarly` in `gets.ts`), with a made-up example marked as one. Her own total replaces it when the search ends. Asking about one thing is not enough to sell. `offer_view` has the variant `instant` or `total`.
- **Bought before the search ends:** the page and Stripe both say she won't see her total first and that we refund her if too few vendors post prices. `plan_orders.early_budget` marks the order. `refundUnbuilt` in `server/plan/orders.ts` settles it after each search, each payment and each scheduled run: kept if the plan can be priced, refunded in full if it is `thin` or the search isn't done within 24 hours. If Stripe refuses, or a later upgrade used the credit, `PLAN_ALERT_EMAIL` gets one message. The live Stripe key needs refund permission. Checkout refuses the $27 plan (`too_few`) once a finished search is `thin`.
- **A paid plan is never blank (2026-12-30).** On 2026-12-28 a buyer clicked our email, paid, and her plan opened empty: the page's first requests each got their own session, so her search sat in one and her payment in the other. Now: requests that can start a session go one at a time (`inTurn` in `src/plan/client.ts`); checkout sends signed proof of the search on screen and answers `search_first`, with no charge, when there is none; the server builds the plan and starts the second search at payment, after every search and on every scheduled run (`buildPaid` in `server/plan/workspaces.ts`); and a paid plan still blank after 30 minutes emails `PLAN_ALERT_EMAIL` once. Owners get a link to their plan in the budget email, never the offer. Tests: `blank-plan.test.ts` and `browser/email-link.mjs`. Run both before publishing anything that touches sessions, checkout or searches.
- The budget is required on the free form (page and server), with five numbers to tap and "Other".
- A `short` plan: each vendor email asks for that vendor's share of the couple's real number, and when new prices or quotes would bring the total down by $50 or more, the plan offers a "Use the lower prices" button.
- `thin` means no posted price for a venue or caterer they asked for, fewer than two priced things, or under 60% priced. We try to leave 10% of the budget for tax, tips and fees. Things they will not give up start at a typical local price and are cut last.
- What she gets, and every claim about her numbers, is worded once in `src/plan/gets.ts` for the pages and the emails.
- `POST wishes` saves their number, guests and must-keeps on the free budget (`plan_budgets.keep`) and answers with the new offer.
- The second search runs when a buyer opens the plan (`runMore` in `server/plan/budgets.ts`): other kinds of local places that tend to cost less, skipping vendors already found; anyone dearer than the usual price is kept only within 40 miles; kept per town for 30 days, inside `PLAN_BUDGET_DAILY_USD`. Needs the treg search. New vendors never replace a pick by themselves. To run one by hand: `POST /api/plan/resume` with the cron secret and `{"id":"<budget>","more":true}`.
- How many real free budgets fit: `scripts/plan-offer-check.ts` (reads only). Browser tests: `tests/plan/browser/offer.mjs`, or everything with `all.sh`.
- Checkout picture: `scripts/plan-product-photo.ts <site>`, then publish, then step 4.

The $49 and $69 tiers include it, and it includes the $9 kit.
- The free budget (town, guests, budget, date, vendors) moves in after payment. Math is in `src/plan/workspace.ts`, screens in `src/plan/planner.tsx`, storage in `server/plan/workspaces.ts`.
- Unknown fees are listed to ask about and never guessed. A posted price stays marked as posted until the couple changes it to a quote.
- Routes: `GET my-budget`, `GET/POST plan`, `POST claim`. A save from an out-of-date device gets a 409 and the newer copy.
- Payment reminders are off until the couple ticks the box. The daily cron job sends them.
- Before deploying: run steps 3 and 4 again (new columns `keep` on `plan_budgets`, `early_budget` and `early_done_at` on `plan_orders`, new product name in Stripe).

## $79 wedding website (/plan/website, /plan/my-plan#website, /w/<address>)
The top tier. Includes everything else in the shop. The couple sets up on the Website and Guests tabs; guests see `/w/<address>`, built whole on the server from published fields only (`server/plan/sitepage.ts`). Rules are in `server/plan/sites.ts`, shared logic in `src/plan/site.ts`, screens in `src/plan/siteui.tsx`.
- Edits go to a draft. Guests see them after Publish. A refund, an end date in the past, or Unpublish closes the site. Hosting is 18 months from payment; guest data is erased 30 days after.
- Reply by text link (private, can be replaced), by exact full name (first reply only), or marked by the couple.
- Before deploying: run steps 3 and 4 of set up again (new tables, new Stripe product).
- To open it for one account without a sale: `scripts/plan-grant.ts --email <address>`, then add `--go`.
- Browser test, both sides: `node tests/plan/browser/site.mjs <base> <folder>`. Purchases: `purchase.mjs` lanes F and G.

## Sales emails
Rules are in `server/plan/followups.ts`, words in `server/plan/mail.ts`. Only people who agreed to tips and got a free budget. 9 AM to 7 PM where the wedding is, 24 hours apart, three in any 7 days, checked again just before sending. A purchase, refund, unsubscribe, bounce or past wedding date stops them.
t1 to t3 and r1 end with what we can say about their own numbers (`say()` in `gets.ts`), and a link that opens those numbers on any device.

| Email | Who and when |
|---|---|
| t1, t2, t3 | Free budget, nothing bought: 4, 48 and 96 hours |
| r1, r2 | Unpaid checkout for the planner or the website: once, after 24 hours |
| a1 | Planner bought, not used after 48 hours |
| c1, c2, c3 | Planner buyers: 24, 72 and 120 hours after first use (`plan_workspaces.used_at`). Not sent if the wedding is after hosting would end |
| w1 | Website bought, never published after 48 hours. Two versions: started or not |
| news | Signed up before the website went on sale (2026-12-26 8:15 AM CT) and finished t1 to t3: once, 48 hours later |

**Subject line test (since 2026-12-26).** Each email has two subjects, in `src/plan/subjects.ts`, split evenly. The body is the same for both. Results: the dashboard's "Subject line test" table, or `scripts/plan-subject-test.ts`. Judge on clicks and purchases: some mail apps open every email by themselves. Clicks are counted by our own page, so people who block tracking are missed. To change a subject, edit that file; results are kept per exact subject.

`PLAN_FOLLOWUPS_ENABLED` turns all of them off. Without `PLAN_WEBSITE_SALES=yes`, c1 to c3, r2 and news stop. Preview or send yourself copies: `scripts/plan-email-preview.ts`.

## Switches
| Name | Effect |
|---|---|
| `VITE_PLAN_SHOP=on` | Shows the shop in nav, /shop, sitemap, search and legal pages. Needs a rebuild. |
| `PLAN_WEBSITE_SALES=yes` | Puts the $79 website on sale and in the menu. On since 2026-12-26. Published sites and replies work either way. |
| `PLAN_OLD_PRODUCTS=off` | Takes the $9, $49 and $69 products off sale. Off since 2026-12-26; `vercel.json` also redirects their pages to the $27 planner, so remove that line to bring them back. Past buyers keep their files and credit. |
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
- `purchase.mjs` lane E buys the $27 planner and needs `--budget demo`. With `COOKIE_FILE=<path>` it saves a session for `planner.mjs`, which checks every planner tab. Run purchase lanes one or two at a time; more can time out on Stripe's page.
- `node --import tsx tests/plan/browser/dashboard-shots.mjs <base> <folder>` pictures the dashboard at four sizes and lists clipped text. Add `social` for 4:5, 9:16 and wide pictures of the example wedding.
