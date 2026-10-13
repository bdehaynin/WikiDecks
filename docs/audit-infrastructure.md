# Infrastructure and scale audit

Inspected 2026-10-12/13, on `codex/overnight-quality-audit`. Initial cloud inspection was read-only. Subsequent verified changes: Stripe API/webhook secrets narrowed to Production scope in Vercel; isolated Preview migration history baselined after a schema comparison, then the three audit migrations applied; synthetic Preview-only fixture/concurrency testing. No Production schema migration, secret rotation, real payment, or statistics reset was performed. Billing unit tests use mocked Stripe/database clients, not real charges. See `audit-progress.md` for the runtime checkpoint and remaining limits.

## Confirmed account state

### Neon

Authenticated Neon CLI 8.0.12 inspected project `empty-mud-76025624` (WikiDex): PostgreSQL 18 in `aws-us-east-2`.

- Production branch `br-plain-star-b4u9jjd1`: primary/default, **not protected**, autoscaling **0.25–2 CU**.
- Preview branch `br-autumn-union-b4tdw0zu` (`vercel-preview`): separate compute, initialized from **parent schema**, autoscaling **0.25–1 CU**. This proves a separate schema-only branch exists; it does **not** prove Vercel's deployed Preview environment uses it.
- Current project history retention is **21,600 seconds (6 hours)**. Logical branch size limit is **1 GiB**. These deserve an explicit recovery/storage plan before meaningful sales and user growth.
- No IP allowlist or private-network restriction; password/TLS authentication and server-only credentials remain essential.
- Local `.env` uses production's `-pooler` hostname with `sslmode=require`; the separate unpooled migration URL also uses TLS. `prisma.config.ts` prefers the unpooled URL for migrations. No credentials are reproduced here.
- Runtime `src/lib/prisma.ts` lazily reuses one Prisma client/pool per process. It does not set explicit pool acquisition/connection limits/timeouts or register a Fluid-compute idle-pool hook. Measure connection behavior before tuning; do not replace Prisma just for scale.
- Endpoint API returns pooled hostnames and `pooler_enabled: false`. Do not infer that pooled hostnames are disabled from this legacy field alone; verify actual application connection metrics.

Read-only diagnostics (`neon inspect db table-sizes`, `vacuum-stats`) found tiny present tables: `cards` 432 KiB, `user_cards` 56 KiB, most other tables 8–16 KiB. Vacuum statistics report no table over its autovacuum threshold. Counts are estimates, sometimes `-1`, and are not exact product counts.

`neon inspect db outliers` could not run because **pg_stat_statements is not installed** in `neondb`. No extension was installed and no statistics were reset. There is therefore no measured production query ranking or evidence that current compute is saturated.

### Vercel

Known intended target: team `team_rhFkAY3aFrtRDd1hwREGd9gK`, project `prj_bnkYrQ6FKqNck2mpisRxDUKsblPm` (`wiki-decks`). Correctly scoped calls currently return an empty project list and 404 for project, deployment, and environment metadata. Both project name and exact ID were tried.

An earlier call using the unsupported nested `query: { teamId }` shape returned a summary with that project/account, Node 24, a READY production deployment, and SSO protection `all_except_custom_domains`. Because it omitted the supported explicit flat scope selector and no deployment SHA could be verified, **this is not fresh verified scoped access**. Do not use it to claim environment isolation, current deployed commit, function region, or deployment protection is confirmed.

No `vercel.json` scheduler/region configuration exists in the repository at audit time. Auction and monthly-guild cron route handlers exist, but their deployed scheduling and `CRON_SECRET` remain unverified. An external scheduler could exist; absence of this file alone does not prove the jobs never run.

### Cloudflare

Zone `wiki-decks.com` is active. Apex and `www` are DNS-only CNAME records to Vercel; **Cloudflare's zone proxy/WAF is not in the request path**, so do not assume Cloudflare zone firewall rules protect Vercel endpoints. Turnstile works independently of DNS proxying.

The production widget is `managed`, restricted to `wiki-decks.com`, with `no_clearance`. It does not allow `.vercel.app`; Preview should use isolated test keys and its separate database, or explicit separate preview hostnames/keys. Confirm `www` redirects to apex before the registration/challenge flow, because `www` is not listed on this widget.

The application uses `interaction-only` display and an on-demand pack challenge after burst activity. Its database-backed pack limiter is shared across instances, allows five actions per minute before step-up, applies a hard ceiling of 60, and grants ten minutes of verified grace. These are application policy choices, not token reuse: Turnstile tokens remain single-use.

Remaining hardening: `src/lib/turnstile.ts` currently checks `success` only, without explicit returned hostname/action validation or fetch timeout. Add environment-aware expected hostname/action checks and reject accidentally configured always-pass testing secrets in Production. Preserve interactive fallback for the managed widget; CSS-hiding a real interactive challenge would strand legitimate visitors.

Cloudflare account metadata reports `enforce_twofactor: false`; this does not establish whether the owner personally uses 2FA. Verify account/member security in the dashboard rather than changing access policy automatically.

### Stripe

Live and test accounts are distinct and were read with the correct `stripe_context`/`livemode` pair.

- Live `charges_enabled: true`; **payouts_enabled: false**.
- Live account reports past-due proof-of-liveness and a verification-document address-mismatch error. This requires the owner's Stripe Dashboard action; uploading documents previously does not prove all requirements are complete.
- The active live PRO price is correctly **799 USD cents per month**.
- Live webhook is enabled at `https://wiki-decks.com/api/stripe/webhook`, API version `2026-09-30.endive`, subscribed to Checkout completed/async success, subscription created/updated/deleted, invoice paid/payment failed.
- Test webhook is also enabled at **the same production URL**. Application code accepts only one configured signing secret. Test delivery cannot be considered validated against the current live secret; use an isolated Preview/test endpoint and its own signing secret. Never make production accept the test secret against the live database to work around this.
- Signing-secret/API-key environment values and matching price ID could not be verified in Vercel due to scoped access failures. No real or test payment was created in this audit.

## Billing fixes made on the audit branch

1. Recharge credit now uses a single parameterized `UPDATE ... LEAST(cap, current_balance + recharge)` inside the purchase-ledger transaction. The prior read-then-absolute-write could overwrite a concurrent pack opening or another recharge. The purchase ledger still prevents duplicate session credits.
2. Webhook replay detection uses Prisma's structured `P2002` code, not an English error-message substring.
3. First-time Stripe customer creation supplies a stable per-user idempotency key, preventing simultaneous checkout tabs from creating separate customer records.

Validation: 12 focused billing unit tests pass, covering unpaid events, signature failures, current subscription period reconciliation, atomic recharge behavior, duplicate deliveries, retryable failure, and concurrent first-customer identity. These are unit checks; an isolated full Checkout → webhook → database test is still required.

Additional audit-branch fixes:

- Guild create/join/leave/gift critical sections now use Serializable isolation with at most three whole-transaction attempts after conflicts. This protects roster capacity, spare-copy counts and daily gift caps against conflicting guild operations. Leaving removes the stale guild wishlist.
- Friend requests use a canonical pair-key transaction advisory lock so opposite directions cannot create two mirror rows. Reviving a rejected reverse request resets requester/addressee to the actual new direction, preserving recipient consent.
- Auction settlement and buyout stamps now compare the observed bid, bidder, and expiry. A last-second bid cannot make settlement pay the wrong seller amount or make buyout refund stale escrow. Listing creation uses Serializable retries for duplicate-copy/capacity races. Bid history fetches participating auctions and one latest user bid per auction, preserving won/lost participation without downloading the entire bid ledger. History still needs cursor pagination as it grows.
- Notification polling already skipped hidden interval ticks. It now also skips offline/overlapping requests and refreshes when visible/online. Presence now pauses hidden/offline with in-flight protection and throttles resume; DM/guild/duel/room polling and cross-tab coordination remain future work.
- The card-details **Notify me** checkbox is currently device-local; the server's profile wishlist has no stored notification preference. This is a demonstrated persistence/behavior gap, not a completed feature. Add a persisted flag/API and filter server notifications before claiming the checkbox controls cross-device alerts.

These fixes are regression-tested with mocked transactions; no live race/load test was performed. Baseline risks in the table below describe code at audit start and must be read with these branch fixes.

Remaining billing cases: concurrent PRO checkouts can create multiple subscriptions because only the already-active local tier is checked; subscription identity is not stored on the user, so an old subscription's deletion can downgrade a newer one. Persist and reconcile subscription identity before supporting upgrades/re-subscriptions at scale. The paid recharge intentionally caps at the free stockpile ceiling; decide whether purchasing while partially/full stocked should be blocked or stored separately so users never unintentionally lose purchased capacity. Do not change these economy/product policies silently.

## Code-level scale risks

These are concrete query shapes, not measured bottlenecks. Line numbers may change as the branch evolves.

| Priority | Evidence at audit start                                                                                                                                        | Consequence and action                                                                                                                                                                                                                         |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High     | `src/lib/server/cards.ts:getPackDrawPool()` calls `prisma.card.findMany()` without projection or bounds                                                        | Every pack reads all card rows, including article text. Replace with per-rarity candidate IDs/counts and fetch only selected cards; keep odds and deterministic draw contracts. Cache immutable catalogue metadata with explicit invalidation. |
| High     | `src/lib/server/collections.ts:getCollectionSets()` fetches all categorized cards and all owned category IDs                                                   | Work/egress grows with total catalogue. Use category aggregates for browsing and paginated cards only after opening a set.                                                                                                                     |
| High     | `src/app/api/market/stats/route.ts` loads all ACTIVE listings and aggregates in JS                                                                             | Use SQL aggregation by rarity plus a cached public summary; exclude expired-but-unsettled listings from active statistics.                                                                                                                     |
| High     | `src/lib/server/auctions.ts:listMyBids()` loads all lifetime bids, builds auction ID set, then fetches all auctions                                            | Lifetime history grows without bounds. Query participating auctions with `bids.some`, cursor pagination and a stable descending date/ID order; retain both won and lost participation.                                                         |
| High     | Auth rate limiter is a process-local `Map` in `src/lib/rate-limit.ts`                                                                                          | It is not a global abuse guard across Vercel instances. Use shared counters/Redis or equivalent persistent atomic storage, and appropriate Vercel firewall limits. Pack mutations already use a database-backed limiter.                       |
| Medium   | Guild join performs count then create in default transaction                                                                                                   | Concurrent entrants can exceed the roster cap. Serialize joins on the guild row or use serializable transaction with retries; the unique member constraint alone does not enforce maxMembers.                                                  |
| Medium   | Friends list reads all friendships; article `extract` is included in several catalogue/auction/grid payloads                                                   | Add bounded/cursor lists; keep summary projections compact and fetch full article on details. Existing friend status indexes are useful.                                                                                                       |
| Medium   | Notification feed polls every 45 seconds (5 seconds on market), issuing at least six data queries; DM/guild chat polls at 4–5 seconds, duel/room at 10 seconds | Pause hidden/offline pages and deduplicate tabs first. Add backoff/in-flight protection. Later use push events plus an indexed durable notification inbox.                                                                                     |
| Medium   | Settlement sweep processes at most 100 due auctions serially, also callable on page load                                                                       | Scheduled bounded worker is appropriate at launch; measure backlog and duration, then move to a queue with idempotent per-auction workers before bursts overwhelm the sweep.                                                                   |

The schema already has useful unique keys and indexes: auction status/expiry, bid auction/amount and bidder/date, owner/card, friendship directional status, guild chat guild/date, market sale card/date, wishlist user/card, purchase Stripe session IDs. Do not indiscriminately add/drop indexes from a tiny database's unused-index counters. Obtain representative query plans and traffic first.

## Launch architecture and growth gates

October 13 implementation update: market summary aggregation now runs in Postgres with bounded result rows, and detailed aggregates cover the complete stated 30-day window. Card-face projections exclude article extracts in catalogue, collection, and pack sources. Category reward ownership counts distinct articles. Wishlist notification preferences now persist on `ProfileWishlist.notify`, and the notification feed honors them; the prepared migration is not applied to Production. The earlier findings table describes the originally observed state where these fixes are now present. Pack/set source query bounds, pagination, runtime verification and load testing remain open.

For the first few hundred users, keep Next.js/Vercel + one Neon primary, the isolated Preview branch, Stripe Checkout, and selective Turnstile. A microservice/sharding rewrite is not warranted by current table sizes. Fix correctness and query bounds before purchasing larger compute.

Before launch:

1. Prove Production/Preview app URLs, database branches, Stripe modes/secrets/prices and Turnstile keys map correctly. Run sandbox payment/replay/async-failure tests with the preview database only.
2. Resolve Stripe payout requirements and confirm actual webhook delivery success, not just endpoint existence.
3. Verify scheduled settlement/month reset, authenticated cron handling, and recovery from repeated/failed ticks.
4. Choose recovery-point/recovery-time objectives, enlarge retention if needed, protect the production branch, and rehearse restore to a separate branch. Six-hour retention is a short incident window.
5. Enable agreed query telemetry, error/latency monitoring, compute/connection/storage alerts, and webhook-failure/backlog alerts. Installing pg_stat_statements changes the database and was not done here.
6. Align Vercel function execution with the database region where supported (`cle1` matches AWS us-east-2), after inspecting actual deployment region. Confirm pooling and explicit timeout budgets from real load.
7. Load-test isolated Preview with representative pack draws, catalogue searches, concurrent bids/settlement, chat, and card transfers. Check p95/p99, error rate, connection wait, deadlocks, CPU/IO, egress, and settlement age. Never stress production overnight.

At thousands of active users: cache catalogue/market aggregate reads; introduce shared auth/abuse limits, compact/paginated APIs, indexed notification inbox, queues for settlement and article enrichment, and visibility-aware polling or managed push. Keep coins/ownership/bids in one transactional writer for correctness.

At tens/hundreds of thousands concurrently active users: model actual requests/user first. For example, 100,000 visible market clients polling every five seconds create **20,000 feed requests/second** before any gameplay; six queries each imply at least **120,000 data reads/second**, plus authentication. Current architecture is not validated for this load. Move live presence/chat/notifications to push fan-out infrastructure, separate immutable catalogue/search workloads from economy writes, use replicas only for staleness-tolerant reads, and load-test/scale compute and worker concurrency from measured saturation. Sharding the economy should be a later evidence-driven decision, not the default launch plan.

## Reference documentation

- [Neon pooled connections](https://neon.com/docs/connect/connection-pooling): pooled application traffic; direct administrative/migration connections.
- [Neon compute management](https://neon.com/docs/manage/endpoints/): autoscaling/connection considerations. Pool capacity is not a claim of corresponding game-user capacity.
- [Vercel regions](https://vercel.com/docs/regions): run functions close to the database and verify actual region.
- [Cloudflare Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/): server validation, returned hostname/action, single-use five-minute tokens.
- [Turnstile appearance modes](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/widget-configurations/): `interaction-only` and invisible-widget distinctions.
- [Stripe webhook handling](https://docs.stripe.com/webhooks): retry, duplicate, ordering and signature considerations.
- [Stripe Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment): fulfill server-side, including asynchronous payments.
