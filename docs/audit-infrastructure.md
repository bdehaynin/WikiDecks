# Infrastructure and scale audit

Inspected 2026-10-12/13, on `codex/overnight-quality-audit`. No Production schema migration, credential rotation, live-mode charge, or statistics reset was performed. Stripe API keys and webhook secrets are now scoped by Vercel environment; Preview has its own Neon database branch and isolated sandbox test flow. The audit branch remains separate from Production. See `audit-progress.md` for the exact runtime checkpoints and pending verification.

Current October 13 checkpoint: the authenticated Vercel dashboard confirms the team and project settings. The latest pushed audit Preview is Ready at commit `fc4a18e` and uses the isolated Neon Preview branch. Stripe sandbox subscription and coin purchases completed with test cards; signed fulfillment, replay protection, invalid signature and wrong-mode rejection passed. Direct Stripe webhook delivery to Preview still receives Vercel Authentication 401; the approved temporary share link was revoked. Vercel now has separate live Production and sandbox Preview API keys, signing secrets and price identifiers. The restored Production key was saved after the last main-branch deployment, so a fresh Production deployment is still required before those values take effect. No live charge was made; payouts remain disabled pending the owner's verification.

## Confirmed account state

### Neon

Authenticated Neon CLI 8.0.12 inspected project `empty-mud-76025624` (WikiDex): PostgreSQL 18 in `aws-us-east-2`.

- Production branch `br-plain-star-b4u9jjd1`: primary/default, **not protected**, autoscaling **0.25–2 CU**.
- Preview branch `br-autumn-union-b4tdw0zu` (`vercel-preview`): separate compute, initialized from **parent schema**, autoscaling **0.25–1 CU**. This proves a separate schema-only branch exists; it does **not** prove Vercel's deployed Preview environment uses it.
- The Vercel Preview `DATABASE_URL` and `DATABASE_URL_UNPOOLED` entries are scoped to Preview; corresponding Production entries are scoped to Production. Synthetic cards and the applied audit migrations were confirmed on the Preview branch, establishing that deployed Preview is isolated from Production.
- Current project history retention is **21,600 seconds (6 hours)**. Logical branch size limit is **1 GiB**. These deserve an explicit recovery/storage plan before meaningful sales and user growth.
- No IP allowlist or private-network restriction; password/TLS authentication and server-only credentials remain essential.
- Local `.env` uses production's `-pooler` hostname with `sslmode=require`; the separate unpooled migration URL also uses TLS. `prisma.config.ts` prefers the unpooled URL for migrations. No credentials are reproduced here.
- Runtime `src/lib/prisma.ts` lazily reuses one Prisma client/pool per process. It does not set explicit pool acquisition/connection limits/timeouts or register a Fluid-compute idle-pool hook. Measure connection behavior before tuning; do not replace Prisma just for scale.
- Endpoint API returns pooled hostnames and `pooler_enabled: false`. Do not infer that pooled hostnames are disabled from this legacy field alone; verify actual application connection metrics.

Read-only diagnostics (`neon inspect db table-sizes`, `vacuum-stats`) found tiny present tables: `cards` 432 KiB, `user_cards` 56 KiB, most other tables 8–16 KiB. Vacuum statistics report no table over its autovacuum threshold. Counts are estimates, sometimes `-1`, and are not exact product counts.

`neon inspect db outliers` could not run because **pg_stat_statements is not installed** in `neondb`. No extension was installed and no statistics were reset. There is therefore no measured production query ranking or evidence that current compute is saturated.

### Vercel

The signed-in dashboard shows team `wiki-decks` and project `wiki-decks`. The Vercel connector's explicitly scoped project calls still return 404; dashboard evidence is used instead. The latest audit Preview deployment is `2J2YK6NY5fLp5vHg8QxXPJBwZyVK`, Ready on `fc4a18e`, with stable branch alias `wiki-decks-git-codex-overnight-quality-audit-wiki-decks.vercel.app`.

Environment-variable labels in the dashboard confirm `STRIPE_SECRET_KEY` is Production-only, `STRIPE_SECRET_KEY_TEST` is Preview-only, and separate `STRIPE_WEBHOOK_SECRET` and `STRIPE_PRO_PRICE_ID` values exist for each environment. `DATABASE_URL` and `DATABASE_URL_UNPOOLED` are also separated by environment. `NEXTAUTH_URL` is Production-only; Preview login/callbacks were observed on the Vercel deployment host. `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` remains shared by Production and Preview; hosted Checkout worked in Preview. Vercel's values are write-only and were not revealed or copied into this report.

The authenticated deployment detail shows Production runs in `iad1` (AWS `us-east-1`), with Fluid Compute enabled, standard 1-vCPU/2-GB functions, Node.js 24, and Standard deployment protection. The Neon Production compute is `aws-us-east-2`; Vercel maps that region to Cleveland `cle1`. The audit branch now declares `regions: ["cle1"]`, so the next Preview deployment can validate same-region function-to-database traffic before any Production release. Production remains on the existing `iad1` deployment.

The environment dashboard reported that a new deployment is needed for environment changes to take effect. Production deployment `3NaxLM3mWJ7CJDQ62u4WPCDr8MsK` is Ready on `main` commit `8a55388`; no Production deploy of the audit branch or merge to `main` was performed. Stripe's sandbox dashboard shows 12 failed deliveries to Production. One inspected delivery returned HTTP 503 with the app response `STRIPE_SECRET_KEY is not set`, even though Vercel currently lists the live key in the Production scope. This confirms the currently serving Production deployment does not have the saved variable; redeploy the approved Production source after the env update before expecting Checkout or webhook handlers to work.

The Vercel Firewall overview showed system mitigations active. In the viewed 24-hour window it reported 4.8k allowed, 991 denied and 339 challenged requests. There were no project custom rules or IP blocks; Bot Protection was Off and AI-bot handling was Allow. Do not turn on a blanket challenge rule without staging the Stripe webhook and cron paths: payments and scheduled calls are non-browser traffic. If abuse requires additional mitigation, add route-specific logging/rate limits and verify those machine-to-machine routes before enforcing challenges.

The authenticated Functions dashboard showed 142 Production invocations and an 11.9% error rate over its displayed 12-hour window. Its route table attributed all visible failures to `/api/stripe/webhook` (12 invocations, 100% error); the other displayed routes had 0% errors. This explains the overall percentage but not the response cause. A sandbox endpoint still targets the Production URL, so wrong-mode test events are a plausible source; this is an inference, not yet confirmed from response logs. The Vercel connector can list the team but its explicitly scoped project/deployment calls return no project, preventing a grouped runtime-error query. Inspect the webhook response logs and correct the sandbox endpoint destination before launch. The dashboard's per-route chart showed a 0–100% scale, resolving the initial visual confusion.

`vercel.json` now declares a daily auction-settlement fallback at 00:00 UTC and a first-of-month guild reset at 00:00 UTC. The authenticated Vercel dashboard shows the project is on Hobby: each cron can run at most daily, with up to an hour of timing variance, and Vercel invokes configured crons only on Production deployments. Fluid Compute is enabled; both cron handlers request its Hobby maximum 300-second function duration. Auction processing is still capped at 100 sequential settlements per tick, so actual throughput and lag must be measured. Auctions are also settled during market activity; lower-latency scheduled closure requires Pro or an external scheduler. A sensitive `CRON_SECRET` is now saved in the project Production environment. Existing Production functions do not receive environment changes retroactively, and the schedule is not active until a Production deployment includes the audit branch's `vercel.json` and cron handlers.

### Cloudflare

Zone `wiki-decks.com` is active. Apex and `www` are DNS-only CNAME records to Vercel; **Cloudflare's zone proxy/WAF is not in the request path**, so do not assume Cloudflare zone firewall rules protect Vercel endpoints. Turnstile works independently of DNS proxying.

The production widget is `managed`, restricted to `wiki-decks.com`, with `no_clearance`. It does not allow `.vercel.app`; Preview should use isolated test keys and its separate database, or explicit separate preview hostnames/keys. Confirm `www` redirects to apex before the registration/challenge flow, because `www` is not listed on this widget.

The application uses `interaction-only` display and an on-demand pack challenge after burst activity. Its database-backed pack limiter is shared across instances, allows five actions per minute before step-up, applies a hard ceiling of 60, and grants ten minutes of verified grace. These are application policy choices, not token reuse: Turnstile tokens remain single-use.

The audit branch now validates Turnstile's returned hostname/action and production mode, rejects known always-pass test secrets in Production, sets a verification timeout, and fails closed after the shared burst limit. The widget is interaction-only and mounted only for pack actions that cross the step-up threshold. Preview uses dedicated test keys and a separate database; no widget is rendered on every page. Reconfirm deployed Production keys and hostname after its next deployment.

Cloudflare account metadata reports `enforce_twofactor: false`; this does not establish whether the owner personally uses 2FA. Verify account/member security in the dashboard rather than changing access policy automatically.

### Stripe

Live and sandbox accounts are distinct and were read with matching `stripe_context`/`livemode` values.

- Live `charges_enabled: true`; **payouts_enabled: false** while the owner's verification is pending. No live charge was made.
- Live account still shows proof-of-liveness/document verification requirements. The owner has submitted identity documents; Stripe has not finished verification yet.
- The live PRO product has a **$7.99 USD/month** price. The isolated sandbox has its own matching test price.
- Vercel's dashboard labels confirm a live `STRIPE_SECRET_KEY` for Production, a sandbox `STRIPE_SECRET_KEY_TEST` for Preview, and separate signing secrets and PRO price IDs for each. Values remain write-only and were not exposed.
- The live webhook remains at `https://wiki-decks.com/api/stripe/webhook` with Checkout, subscription, and invoice events. Stripe route metrics show twelve Production webhook invocations, all **5XX**, during the observed 12-hour window. The sandbox endpoint that targeted Production has been disabled; Stripe's sandbox dashboard confirms its 12 deliveries failed, and the inspected response is HTTP 503 with `STRIPE_SECRET_KEY is not set`. The active Production deployment has not picked up the saved key. The sandbox endpoint for audit Preview was also returning **401 Vercel Authentication** on its 12 attempts, so it has been disabled until Preview can accept verified machine-to-machine requests. Both test destinations are disabled; the live Production endpoint remains enabled.
- The temporary Hobby share URL used for signed-event replay was revoked after the approved test. The earlier successful signed manual replays validate application fulfillment, not unattended Stripe delivery. Production and Preview must not share webhook secrets or databases to work around deployment protection.
- Sandbox Checkout completed a **$7.99/month PRO subscription** and a **$2.49 one-time 1,000-coin purchase** with Stripe test-card details. Fulfillment credited PRO/coins once, duplicate event replay did not duplicate value, and invalid signatures/wrong livemode were rejected. The subscription was canceled at period end through the portal and the update event was replayed. Renewal, final deletion, and asynchronous payment failure remain untested.

Live verification recheck on October 13: charges are enabled, but payouts remain disabled and Stripe still reports proof-of-liveness as due/past-due plus a verification error that the account address does not match the submitted verification document. The uploaded-document status field alone does not clear the account requirements. No personal address, contact details, or document identifiers are stored in this report. Resolve the mismatch and remaining liveness requirement with Stripe before accepting real payments or expecting payouts.

## Billing fixes made on the audit branch

1. Recharge credit now uses a single parameterized `UPDATE ... LEAST(cap, current_balance + recharge)` inside the purchase-ledger transaction. The prior read-then-absolute-write could overwrite a concurrent pack opening or another recharge. The purchase ledger still prevents duplicate session credits.
2. Webhook replay detection uses Prisma's structured `P2002` code, not an English error-message substring.
3. First-time Stripe customer creation supplies a stable per-user idempotency key, preventing simultaneous checkout tabs from creating separate customer records.

Validation: 12 focused billing unit tests pass, covering unpaid events, signature failures, current subscription period reconciliation, atomic recharge behavior, duplicate deliveries, retryable failure, and concurrent first-customer identity. In addition, the test-mode Checkout and signed webhook fulfillment/replay path was exercised against the isolated Preview deployment/database. Automatic Stripe-to-Preview delivery is still blocked by Vercel Authentication.

Additional audit-branch fixes:

- Guild create/join/leave/gift critical sections now use Serializable isolation with at most three whole-transaction attempts after conflicts. This protects roster capacity, spare-copy counts and daily gift caps against conflicting guild operations. Leaving removes the stale guild wishlist.
- Friend requests use a canonical pair-key transaction advisory lock so opposite directions cannot create two mirror rows. Reviving a rejected reverse request resets requester/addressee to the actual new direction, preserving recipient consent.
- Auction settlement and buyout stamps now compare the observed bid, bidder, and expiry. A last-second bid cannot make settlement pay the wrong seller amount or make buyout refund stale escrow. Listing creation uses Serializable retries for duplicate-copy/capacity races. Bid history fetches participating auctions and one latest user bid per auction, preserving won/lost participation without downloading the entire bid ledger. History still needs cursor pagination as it grows.
- Notification, presence, DM, guild chat, tactical-duel and room polling now pauses in hidden/offline tabs, allows one request at a time and refreshes on resume. Multiple visible tabs still poll independently; push fan-out is future work.
- Wishlist notification preference now persists on `ProfileWishlist.notify`; the Preview migration and synthetic notification behavior were verified. Production remains unmigrated until an approved deployment/migration plan.

The code changes have unit/regression coverage. Isolated Neon Preview concurrency runs also exercised auction, guild, trade and battle transaction races. These targeted checks are not a representative load test. The table below lists current remaining risks.

Remaining billing cases: concurrent PRO checkouts can create multiple subscriptions because only the already-active local tier is checked; subscription identity is not stored on the user, so an old subscription's deletion can downgrade a newer one. Persist and reconcile subscription identity before supporting upgrades/re-subscriptions at scale. The paid recharge intentionally caps at the free stockpile ceiling; decide whether purchasing while partially/full stocked should be blocked or stored separately so users never unintentionally lose purchased capacity. Do not change these economy/product policies silently.

## Code-level scale risks

These are concrete query shapes, not measured bottlenecks. Line numbers may change as the branch evolves.

| Priority | Current evidence                                                                                                                                                              | Consequence and action                                                                                                                                                                                                                                |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High     | `src/lib/server/cards.ts:getPackDrawPool()` now selects compact card-face fields, but still fetches every card row on each draw                                               | Per-pull DB work still grows with catalog size. Replace with per-rarity counts and a seeded, unbiased candidate strategy; preserve rarity fallthrough, duplicate handling and deterministic replay. Cache immutable card-face data with invalidation. |
| High     | `src/lib/server/collections.ts:getCollectionSets()` fetches every categorized card and all owned category IDs                                                                 | Work/egress grows with catalog size. Keep overview progress/reward aggregates small; fetch paginated cards only after opening a set.                                                                                                                  |
| High     | `src/lib/server/auctions.ts:listMyBids()` now queries participating auctions and only each user's latest bid; it still returns all matching lifetime auctions                 | Correct won/lost participation is retained, but memory, card payload and response size grow without bound. Add stable cursor pagination to the API and UI.                                                                                            |
| High     | Login/registration abuse guards in `src/lib/rate-limit.ts` use process-local `Map` state                                                                                      | Limits differ across Vercel instances and disappear on cold starts. Add shared atomic counters/Redis or equivalent, plus suitable edge firewall limits. Pack actions already use DB-backed per-user windows.                                          |
| High     | `src/app/api/messages/threads/route.ts` scans only the 200 most recent individual messages, then groups threads in JavaScript                                                 | A very active user can hide older conversation partners, while a single prolific thread can crowd out other threads. Use a query that pages latest-per-partner rows and separate unread aggregation.                                                  |
| Medium   | Guild join/create/leave and gift operations now use Serializable transactions with conflict retries; the API/UI capacity and 2,500-coin founding-cost disclosure fix is local | Membership oversubscription has a real-Postgres final-seat race test. Finish verification/deploy of the directory capacity and price disclosure patch; add activity/role management checks.                                                           |
| Medium   | Friends lists and parts of the guild directory still load broad collections; guild score ranking considers only the 100 newest directory candidates                           | Add cursor-based directory/friend pagination and decide how to compute globally representative guild rank without loading every collection.                                                                                                           |
| Medium   | Polling now pauses in hidden/offline tabs and serializes requests, but many visible clients still independently poll DM/guild/battle/notification endpoints                   | Add bounded backoff and tab coordination, then move presence/chat/notifications to push fan-out when measured request rates justify it.                                                                                                               |
| Medium   | Settlement sweep processes at most 100 due auctions serially, and may also run on page load                                                                                   | Verify the scheduled worker, measure settlement lag, then move to idempotent queue workers before bursts overwhelm the sweep.                                                                                                                         |

The schema already has useful unique keys and indexes: auction status/expiry, bid auction/amount and bidder/date, owner/card, friendship directional status, guild chat guild/date, market sale card/date, wishlist user/card, purchase Stripe session IDs. Do not indiscriminately add/drop indexes from a tiny database's unused-index counters. Obtain representative query plans and traffic first.

## Launch architecture and growth gates

October 13 implementation update: market summary aggregation now runs in Postgres with bounded result rows, and detailed aggregates cover the complete stated 30-day window. Card-face projections exclude article extracts in catalogue, collection, and pack sources. Category reward ownership counts distinct articles. Wishlist notification preferences now persist on `ProfileWishlist.notify`, and the notification feed honors them; that migration is applied to isolated Preview, not Production. Visibility-aware polling pauses work in hidden/offline tabs. The earlier audit findings document initial issues that have since changed; the table above identifies current remaining gaps. Pack/set query bounds, pagination, runtime verification and representative load testing remain open.

For the first few hundred users, keep Next.js/Vercel + one Neon primary, the isolated Preview branch, Stripe Checkout, and selective Turnstile. A microservice/sharding rewrite is not warranted by current table sizes. Fix correctness and query bounds before purchasing larger compute.

Before launch:

1. Prove Production/Preview app URLs, database branches, Stripe modes/secrets/prices and Turnstile keys map correctly. Run sandbox payment/replay/async-failure tests with the preview database only.
2. Resolve Stripe payout requirements and confirm actual webhook delivery success, not just endpoint existence.
3. Verify scheduled settlement/month reset, authenticated cron handling, and recovery from repeated/failed ticks.
4. Choose recovery-point/recovery-time objectives, enlarge retention if needed, protect the production branch, and rehearse restore to a separate branch. Six-hour retention is a short incident window.
5. Enable agreed query telemetry, error/latency monitoring, compute/connection/storage alerts, and webhook-failure/backlog alerts. Installing pg_stat_statements changes the database and was not done here.
6. Confirm the audit Preview's `cle1` execution and measure its DB request latency; the current Production deployment still runs in `iad1`. Confirm pooling and explicit timeout budgets from real load before promoting region configuration.
7. Load-test isolated Preview with representative pack draws, catalogue searches, concurrent bids/settlement, chat, and card transfers. Check p95/p99, error rate, connection wait, deadlocks, CPU/IO, egress, and settlement age. Never stress production overnight.

At thousands of active users: cache catalogue/market aggregate reads; introduce shared auth/abuse limits, compact/paginated APIs, indexed notification inbox, queues for settlement and article enrichment, and visibility-aware polling or managed push. Keep coins/ownership/bids in one transactional writer for correctness.

At tens/hundreds of thousands concurrently active users: model actual requests/user first. For example, 100,000 visible market clients polling every five seconds create **20,000 feed requests/second** before any gameplay; six queries each imply at least **120,000 data reads/second**, plus authentication. Current architecture is not validated for this load. Move live presence/chat/notifications to push fan-out infrastructure, separate immutable catalogue/search workloads from economy writes, use replicas only for staleness-tolerant reads, and load-test/scale compute and worker concurrency from measured saturation. Sharding the economy should be a later evidence-driven decision, not the default launch plan.

## Reference documentation

- [Neon pooled connections](https://neon.com/docs/connect/connection-pooling): pooled application traffic; direct administrative/migration connections.
- [Neon compute management](https://neon.com/docs/manage/endpoints/): autoscaling/connection considerations. Pool capacity is not a claim of corresponding game-user capacity.
- [Vercel regions](https://vercel.com/docs/regions): run functions close to the database and verify actual region.
- [Vercel Cron limits](https://vercel.com/docs/cron-jobs/usage-and-pricing): Hobby is limited to daily execution with hourly timing precision; [cron setup](https://vercel.com/docs/cron-jobs/quickstart) is production-deployment-only.
- [Cloudflare Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/): server validation, returned hostname/action, single-use five-minute tokens.
- [Turnstile appearance modes](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/widget-configurations/): `interaction-only` and invisible-widget distinctions.
- [Stripe webhook handling](https://docs.stripe.com/webhooks): retry, duplicate, ordering and signature considerations.
- [Stripe Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment): fulfill server-side, including asynchronous payments.
