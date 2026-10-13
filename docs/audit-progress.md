# WikiDecks overnight quality audit

Branch: `codex/overnight-quality-audit`. Started 2026-10-12.

## Scope and continuation

The user requested continued autonomous audit and improvements on this branch. Keep changes off `main`; verify changes and push reviewable branch checkpoints. Do not apply unreviewed schema migrations to production. Validate payments in test mode, without live charges. Never print credentials.

## Requested work

- [ ] Centered circular pack selector: immediate neighbors, smooth last/first wrap, selected purchase panel always matches.
- [ ] Short consistent card summaries by default, article lead only in detail view; uniform footer separator.
- [ ] Interactive favorite stars on owned cards including fresh pulls, with collection favorites filtering.
- [ ] One notification control per viewport/drawer; no duplicate hidden polling.
- [ ] Reuse collection rarity filter styling everywhere.
- [ ] Catalog wishlist filter, full catalog counts by rarity and total, sort by rarity/title/ATK/DEF.
- [ ] WikiMasters observed card/scoring behavior, with evidence and limits rather than invented formulas.
- [ ] Duel and battle reference comparison, correctness, concurrency and retry tests.
- [ ] Guild, friends, trades, messages and auction correctness/security audit.
- [ ] Database query bounds, projections, indexes, connection pooling and launch scalability.
- [ ] Vercel configuration/deployment and preview isolation verification.
- [ ] Neon configuration/branch isolation/retention audit.
- [ ] Cloudflare DNS/Turnstile action/hostname validation audit.
- [ ] Stripe webhook/payment/subscription test validation and live readiness audit.
- [ ] Desktop/mobile browser QA and full production build/test verification.

## Current runtime checkpoint — October 13

Vercel dashboard metadata confirms separate Production/Preview `NEXTAUTH_SECRET`, Stripe API/signing secrets, database URLs, Neon branch markers, and Turnstile settings. Secret values were not revealed. Production was not redeployed or migrated. The current audit Preview is Ready; its Stripe sandbox endpoint remains disabled with 15 failed deliveries to a Vercel-protected webhook. The Vercel access connector returned 404 for the deployment and branch alias. An owner-approved share link was created from the dashboard and revoked immediately; no Stripe endpoint was changed and no new event was sent. See `audit-infrastructure.md` for the distinction between successful signed-event replay and the still-unverified unattended webhook delivery.

## Evidence and findings

- WikiMasters authenticated `/global-collection`: grid card `1984 (roman)` displays a one-line description; clicking it populates the card body's lead paragraphs in its inspector. Inspector separately exposes Q-Score, ATK, DEF and 30-day views. Visible values do not establish the private scoring formula.
- Existing WikiDecks pack carousel couples CSS scrolling with index updates and timer-based echo suppression, allowing scroll state to override the clicked selection. Replacing with one controlled circular index avoids this source of disagreement.
- Existing normal WikiCard faces prefer `extract` over `snippet`, contrary to the requested behavior. Pack opening also deliberately injects the extract after a timer; remove that behavior.
- Mobile navigation drawer renders its own logo/notification header and a second one inside SidebarBody. Desktop/mobile hidden bell instances also mount simultaneously.

See `audit-duels.md` and `audit-infrastructure.md` for bounded investigation reports as they become available.

## Validation / remaining limits

In progress. Report individual verified paths separately from untested live behavior. Hundreds of thousands of concurrent users is a future capacity target, not a capacity proven by source review or a small test run.

### Implementation checkpoint — October 13

Implemented, with browser acceptance still pending:

- Controlled circular pack selection with centered selected cover, immediate wraparound neighbors, keyboard focus, and swipe/tap suppression. Tests repeatedly cross the last/first boundary.
- Short cleaned summary on normal cards; article text loads in the inspector. Footer separator is anchored to the stats row.
- Real owned-copy favorite buttons, including exact IDs returned by fresh pulls. Duplicate article pulls retain separate copy IDs and their individual variants. Landing and selection-only pickers remain without favorite controls.
- One mounted notification control per desktop/mobile/drawer state. Feed and presence polling pause offline/hidden and avoid overlapping requests.
- Shared Collection-style rarity chips across catalog, collection, auctions, collection sets, and trade picker. Catalog supports wishlist-only, rarity/title/ATK/DEF sorting, global total and per-rarity counts, and stale-response protection.
- Server-backed wishlist membership lookup and notification preference, with optimistic rollback on errors. Feed queries respect the persisted preference. Requires the prepared branch migration.
- Distinct-article ownership for set completion: duplicate copies cannot substitute for missing members. Serializable claims retry conflicts and preserve the unique payout ledger.
- Market summary aggregates in SQL, returning at most six rarity rows. Thirty-day statistics now use all qualifying sales rather than the twenty-item recent-sales display limit.
- Compact card projections omit article extracts in catalog, collection, and pack source queries; pack responses preserve the sensitive-content flag. Standard, store, and daily pack draws now sample exact integer ranks from dense per-rarity slot tables and resolve them through a composite primary key. The themed-pack route still loads all cards before applying its category filter.
- Turnstile validates expected action and hostname, uses a ten-second timeout, rejects test secrets and empty/localhost allowlists in Production, and fails closed if a deployed Preview lacks its secret. Official dummy-key metadata exception applies only outside Production. Existing production widget configuration was not changed.
- Duel, guild, friendship, auction, and Stripe transaction fixes are described in the dedicated reports. Scoring reconstruction is empirical; stored stats were deliberately not rebalanced.

Validation checkpoint: final production build succeeds; `npm run verify` passes TypeScript, ESLint and repository formatting; all **1,159 tests in 138 files pass**. No schema migration has been applied to Production.

### Runtime checkpoint — October 13, morning

- Vercel dashboard is authenticated and accessible. Database, unpooled database, Neon branch marker and Turnstile variables have separate Production/Preview scopes. Their write-only values were not revealed, so the deployed branch mapping is still unproven.
- Stripe API and webhook secrets were shared across Production/Preview. Their scope was narrowed to Production only, preserving existing values. Vercel confirmed the save; existing deployments retain their old environment until replaced. Screenshot: ignored `.cache/vercel-stripe-production-scope.jpg`.
- Application guards now reject live Stripe keys/events in Preview and test keys/events in Production. PRO displays use the approved $7.99/month constant. Checkout validates active USD monthly amount/interval/mode and refuses an old pending session with a different price ID.
- The schema-only Neon Preview branch had no Prisma history. A read-only diff proved it identical to `main`, then the thirty main migrations were baselined and all three audit migrations applied there. A final schema diff reported no difference. Production was not targeted.
- Synthetic users/cards were seeded only in that verified Preview endpoint. Local dev targets its pooled connection with TLS `verify-full`, official Turnstile dummy keys and deliberately invalid Stripe credentials. Fixture scripts/credentials remain in ignored `.cache`.
- Real Postgres concurrency run `5c6af039` passed: rival accepts yielded `ok/not_pending`, duplicate listings `ok/already_listed`, competing bids `too_low/ok` with conserved escrow, parallel settlement wrote exactly one sale/transferred copy, and final-seat guild joins yielded `full/ok` without exceeding capacity.
- This run exposed Prisma 7 adapter commit conflicts (`DriverAdapterError.cause.kind = TransactionWriteConflict`) that were missed by P2034-only retry checks. The installed adapter maps PostgreSQL 40001/40P01 to that shape. Shared conflict classification and bounded whole-transaction retries now cover auction, guild, trade and collection rewards; tests reject unrelated/message-only errors.
- Desktop browser verified the selected panel/cover match across 1→10→1, and PRO shows $7.99. Opening replaces selection with the reveal stage. An exact fresh-copy star persisted through the API, loaded article text replaced the short summary in details, and an unstarred copy was listed contextually without leaving the pack. At 390×844 the listing dialog and reveal controls fit; only one notification bell is mounted. Screenshot: ignored `.cache/audit-mobile-pack-reveal.jpg` (synthetic fixture artwork/text).
- An earlier runtime check requested `.mp3` audio paths and got 404; the audit branch now references four shipped `.wav` files, and sound is controlled by the Settings checkbox with no navigation/button sounds. The live Production domain still returns 404 for those `.wav` assets because Production has not received this branch. Preview asset requests redirect to Vercel SSO, so the deployment's audio delivery is not yet verified. Browser acceptance remains partial, not all-screen approval.
- Mobile collection favorites persist after reload and filter to the correct owned copy. Browser testing exposed unfiltered totals driving the “Show more” action; the API now returns `filteredCount` separately, and the corrected browser no longer offers nonexistent remaining favorites.
- The owner entered a sandbox-only Stripe test key in Vercel Preview, with its $7.99 monthly price and webhook secret. Checkout, portal, replay, and cancellation update were validated in test mode; both webhook endpoints that returned 5XX were disabled. A secure unattended Preview webhook endpoint still needs to be configured and tested after the Preview URL stabilizes.

### Sandbox deployment preparation — October 13

The owner entered a Preview key, then chose separate names: `STRIPE_SECRET_KEY` for Production and `STRIPE_SECRET_KEY_TEST` for Preview. Dashboard metadata confirms those scopes. The follow-up code selects the test name only in Preview, rejects wrong-mode credentials, and rebuilds its cached Stripe client if the configured key changes.

- Initial audit deployment `EkykqA8Mpw8QD4URxgkbSkKWZjwi` / `wiki-decks-dxl637n9w-wiki-decks.vercel.app` is Ready at commit `2f8870e8988bb74a8020831d3f92d7598ee2e703`. Its landing renders the synthetic Preview cards: this is direct runtime evidence that the deployed application reads the isolated database.
- Stable alias advertised by Vercel: `wiki-decks-git-codex-overnight-quality-audit-wiki-decks.vercel.app`. DNS resolves; direct browser API navigation to that alias was blocked by the browser client. The unique deployment URL works. Alias delivery still needs verifying through the actual test webhook.
- Sandbox account `acct_1UPlN2K8E1nzxovc` has new monthly USD 799 price `price_1UQ5t7K8E1nzxovck309PX9i`, on the existing PRO product. Preview `STRIPE_PRO_PRICE_ID` is set to it as Config. The existing Production variable was narrowed to Production and explicitly set to verified live USD 799 price `price_1UPsVPKIdMi3SHdWkSRd3XyA`.
- New sandbox endpoint `we_1UQ5uQK8E1nzxovcqfJP72me` targets the stable audit branch `/api/stripe/webhook` with checkout, subscription and invoice lifecycle events. Its secret was saved as a Preview-only Secret in Vercel. The old sandbox endpoint still targets Production and should be disabled once the new delivery is verified. No live endpoint or key was rotated.
- The deployed `/api/auth/providers` response showed Production `wiki-decks.com` sign-in/callback URLs. `NEXTAUTH_URL` was narrowed to Production; the installed NextAuth 4 code uses the trusted Vercel forwarded host when this variable is absent. A new Preview deployment must prove the corrected callbacks.
- Payment/portal/cosmetic return URLs now accept the request origin only when it matches the deployment's own assigned HTTPS branch/deployment host; other hosts fall back to Vercel's assigned origin. Production stays pinned to its canonical URL. This prevents Preview payments returning to Production or another untrusted host.
- These environment changes require a new deployment. Sandbox Checkout, webhook delivery/replay, renewal/cancellation and account-mode alignment are still unverified at this preparation checkpoint.

Still required: remaining rendered desktop/mobile acceptance, deployed Preview environment mapping and replacement of old previews, real sandbox Checkout/webhook lifecycle validation, remaining social/message checks and complete battle sessions, bounded pack-draw and collection-facet queries, and representative load testing beyond the bounded concurrency scenarios above. Do not present this checkpoint as launch approval or completed infrastructure verification.

### Checkout follow-up — October 13

- Deployment `BEmYuDH6FahKKmia12HPGKr3fQzv` at commit `130ea5d` verified Preview-local authentication callbacks and synthetic account login. Checkout reached Stripe but failed because the supplied test key belonged to the main account's shared test mode, while the configured price belongs to the separate WikiDecks sandbox. The owner reports replacing it with the sandbox key; the next deployment must verify this at runtime.
- Checkout return URLs now go to the existing `/pro` page. Added a redirect for older sessions frozen with `/pro/success`, which previously had no route. Return status says confirmation is pending rather than treating a query parameter as proof of payment.
- Billing errors now log only bounded diagnostic fields and approved account IDs, omitting raw SDK errors, headers, messages and payment objects. Six focused test files (35 tests) and TypeScript, ESLint and formatting checks pass.
- The first synthetic account may retain a customer ID from the earlier wrong-account attempt. Use the second synthetic account for a clean sandbox test; do not reset actual user billing records.

### Sandbox payment validation — October 13

- Preview deployment `FTrVdcySAgfdt57TpXxJgREYuTYR`, commit `4a73c32`, is Ready. The stable branch hostname works after normal root navigation. The corrected key created Checkout in the intended separate sandbox.
- Synthetic player 2 completed a Stripe test-card subscription for USD 799/month (`sub_1UQ6dIK8E1nzxovcv063ib1W`) and a USD 249 purchase of 1,000 wikicoins. No live charges were made. Hosted Checkout returned to Preview, and the sandbox billing portal displayed the paid invoice and correct subscription.
- At this checkpoint direct Stripe webhook delivery was **blocked by Vercel Authentication (401)**. A later, separately approved one-event sandbox probe used a temporary project-wide Vercel automation bypass and returned HTTP 200; the endpoint is now disabled and the bypass secret revoked (see “Final sandbox webhook probe” below).
- Using the temporary access cookie, the genuine paid sandbox events were signed and replayed into the deployed Preview handler twice. Subscription entitlement/expiry were correct; the coin balance changed from 100,000 to 101,000 exactly once. Missing/bad signatures and a signed wrong-mode event returned 400. This verified deployed handler behavior; the later one-event sandbox probe also verified unattended endpoint delivery with HTTP 200.
- Portal cancellation scheduled service end for November 13. Replaying its actual update twice preserved PRO until the paid expiry. Renewal and final deletion are not yet exercised at runtime.
- The temporary share link was revoked after these checks; the dashboard returned to "Only people with access" and the former link returned a 302 instead of the active link's cookie-setting 307. Temporary local share-token and webhook-secret files were removed. Screenshot evidence remains in ignored `.cache/audit-sandbox-paid-portal.png` and `.cache/audit-preview-share-revoked.png`.
- Set reward claims now aggregate counts by rarity in Postgres (at most six result rows), retaining distinct owned-article checks and serializable claims. The set overview now aggregates ownership by category/rarity in Postgres; expanding a set loads bounded 60-card keyset pages, and add-missing-to-wishlist uses one idempotent `INSERT … SELECT` that excludes owned cards. Focused route/server/UI tests pass. This local follow-up remains undeployed until a branch build is Ready and rendered.

### Daily PRO feature repair — October 13

Source review after the sandbox upgrade found the PRO carousel panel always sold membership and never offered the existing daily claim endpoint. The panel now checks membership, starts a claim with selective Turnstile step-up, replaces itself with the standard opening sequence, and shows the next claim time afterward. The odds dialog includes the daily PRO distribution.

The endpoint previously loaded three seven-card Vault draws and deduplicated them, so it could grant fewer than the promised fifteen cards. It now performs one fifteen-slot draw using the same Vault weights, preserves duplicate articles as distinct copy IDs/variants, refuses short draws without consuming the allowance, and repeats the active membership predicate atomically with the cooldown claim. This also reduces catalogue reads from three to one per claim.

Unused `/api/packs/open` demo GET is retired (410): it could invoke catalogue minting without authentication. The unused legacy `/api/packs/free` separate cooldown is also retired in favor of `/api/packs/open-free` stockpiled boosters, preventing a second independent free allowance and an unguarded minting path. Existing UI uses the stockpiled endpoint. Default server opening seeds now use `crypto.randomUUID()`.

Five focused files / 24 tests and repository verification pass. Browser acceptance of the newly exposed PRO claim remains pending until its Preview deployment is Ready.

Runtime acceptance: commit `9db7c12` deployed Ready (`FfQqiTkEo9Ke64HjZMiHTAnQC8bp`). Synthetic player 2 claimed the daily pack through the browser: collection grew from 18 to 33 copies, the selector was replaced by a fifteen-card reveal, and finishing restored the PRO panel with its next-claim timestamp. Added a read-only authenticated claim-status endpoint so reloads preserve cooldown display. The complete suite at this checkpoint passed **1,180 tests / 143 files**.

Replaced missing audio placeholders with four quiet original synthesized PCM WAV assets, and added an asset integrity check. Sound preference now synchronizes mounted consumers/other tabs; background audio stops on mute, hidden pages and unmount. Focused audio/settings/asset tests and repository verification pass.

Real database battle run `bd16a258` completed a five-turn tactical duel and a two-round group battle using new synthetic Preview users. Concurrent accepts succeeded once, duplicate turn answers resolved once, replay after completion left balances unchanged, and concurrent room respondents advanced each round once. Evidence: ignored `.cache/audit-preview-battles.json`. These exercise server functions against Postgres; rendered battle UI acceptance remains separate.

### Social polling and mobile install review — October 13

DM threads/conversations, guild chat, tactical duels and battle rooms now share a visible/online polling hook. It schedules the next read after completion, pauses hidden/offline tabs, refreshes on resume, and cleans up timers/listeners. Completed/cancelled/declined battle views stop polling. Three behavioral tests cover visibility, connectivity, slow requests, disabled views and unmount; repository verification passes.

The mobile install guide's existing Aa/More sequence disagreed with Apple's current documentation. Safari 26 now refers to More, Safari 27 to Page Menu, with direct Share for other toolbar layouts; both include Edit Actions, Open as Web App and Add. Older/other iOS browsers receive a Safari fallback. Chrome manual instructions include Install and create shortcut → Install, retaining the older Home screen label. The banner no longer promises unimplemented push notifications. Twenty install/platform tests pass. Sources: [Apple iOS 27](https://support.apple.com/en-mide/guide/iphone/iphea86e5236/27/ios/27), [Apple iOS 26](https://support.apple.com/en-mide/guide/iphone/iphea86e5236/26/ios/26), [Chrome Android](https://support.google.com/chrome/answer/9658361/use-progressive-web-apps-android?co=GENIE.Platform%3DAndroid&hl=en-GB). Native installation on physical devices is not yet verified.

Deployed catalog acceptance: counts are global, wishlist-only returns the newly added synthetic card, defense-descending puts the largest DEF first, and normal summaries expand to fetched article text in details. At a measured 390px viewport the catalog is contained (375px document width including its scrollbar gutter) and search/sort/wishlist/rarity controls wrap. Screenshot: ignored `.cache/audit-mobile-catalog.png`.

### Auction history and set acceptance — October 13

At phone width, collection sets expand into their card checklist. A new unowned synthetic Science member changed progress to 9/10 and disabled claiming; the bulk missing-card action persisted exactly that missing article to the synthetic player's wishlist.

History review found instant buyouts absent when the buyer had no bid row. A real Postgres test also revealed the deeper cause: buyout settlement only changed status, leaving the old highest bidder and standing bid on the auction. Settlement now atomically records the actual buyer and full buyout price while refunding the prior escrow from its pre-update snapshot. History includes bid participation OR the recorded winner, uses the paid final amount for winners, and labels completed rows Won/Lost. Its card projection no longer fetches article extracts.

The first bounded history run failed and exposed this bug; after the fix, run `b4f0927c` verified an instant purchase with zero bid rows plus a contested auction: buyer history has two wins, the losing bidder has one loss, with no duplicate auction entries. Unit tests cover correct winner/amount, previous-bid refund and the existing conditional race guard. Existing historical Production buyouts have not been rewritten; any affected old rows need evidence-based reconciliation. History pagination remains open.

Final verification interruption: the full regression run completed with 1,186 passing tests and one failure expecting the old generic "COMPLETED" label. Its assertion now expects the clearer "Won" label. TypeScript also caught the compact history projection's missing optional `extract` annotation; that input type is corrected. Rerunning checks and committing this latest auction follow-up are pending: automatic approval review hit the account usage limit and refused to execute the verification command. This was a review-service limit, not an unsafe-action determination. Last pushed commit remains `fc4a18e`; the auction fix is saved locally and must be validated before pushing.

### Continued browser/source acceptance during the command-review limit

- Dune artwork origin is verified from the actual Commons file page: sandworm cosplay by SpiritedMichelle, CC BY-SA 4.0. Six canonical titles have explicit overrides, with database custom URLs taking precedence. `audit-artwork.md` documents this; a local inspector credit/source/license follow-up and tests are prepared but not executed.
- `audit-acceptance.md` maps the full original scope to evidence and remaining proof. Battle/infrastructure reports now distinguish their initial mocked/read-only checkpoint from subsequent real Preview validation.
- The deployed guest landing visibly separates the two columns and fades the card strip edges; source uses a 76-second transform animation paused on hover. Guest cards have no favorite controls. Screenshot: ignored `.cache/audit-guest-landing.png`. Actual pointer-hover behavior still needs rendered acceptance.
- Synthetic player 2 searched for player 1 and sent a request. Player 1 signed in, saw the incoming request, accepted it, and saw one online friend with profile/duel/whisper links. A synthetic direct message persisted after reload with the conversation preview. No real player was contacted. Screenshot: `.cache/audit-friend-accepted.png`.
- Synthetic player 1 founded `Audit UI Guild October 13` (tag `AUI3`). Player 2 later joined; both sessions showed the updated roster, score and shared chat. The recipient opened the whisper and its unread badge cleared on the next thread refresh.
- The Preview guild directory showed full guilds as joinable and omitted the 2,500-coin founding cost. Both disclosures are fixed locally and await a deployed acceptance check.

Two-account Preview acceptance continued: AuditPlayer2 joined AuditPlayer1's guild, its roster, member count, card score and guild total updated, and the second player's chat message appeared after switching back to the leader. The recipient session opened the persisted direct message and its unread badge cleared. Screenshot: `.cache/audit-guild-chat.png`.

The guild directory finding is fixed locally: list responses now include the maximum membership, full guilds show a disabled “Guild full” action, and cards display `members / capacity`. The founding modal now states its 2,500 wikicoin cost before submission; the previous Preview creation charged that amount without disclosure. These local changes still need formatting, typecheck, tests, Preview deployment and rendered acceptance.

Rendered Preview review of `/duels` found the main 3v3 deck selector permanently rendering its loading state. `loadSetup()` sets `collectionLoading` true but had no `finally` reset; the tactical panel below loaded the same account's collection, supporting that the main page's own flag was the defect. Added `setCollectionLoading(false)` in `finally`. This local correction needs regression checks and a deployed browser acceptance pass before claiming the duel flow works.

Trade UI acceptance passed between the same synthetic friends: a one-for-one Reference card 13 trade showed equal 4,800 power, arrived in the recipient inbox, accepted cleanly, and appeared as ACCEPTED in recipient history. No real players or cards were involved. Screenshot: `.cache/audit-trade-history.png`.

Vercel Observability resolves the Production error signal to `/api/stripe/webhook`: 12 of 12 invocations were **5XX**, while the other displayed routes were at 0%, over the same 12-hour view. Stripe's sandbox dashboard showed 12 failed deliveries to the test endpoint that pointed at Production; an inspected response is HTTP 503 with `STRIPE_SECRET_KEY is not set`. Vercel lists the live key in Production but the active `main` deployment (`8a55388`, `3NaxLM3mWJ7CJDQ62u4WPCDr8MsK`) has not picked up that change. The separate sandbox endpoint to Preview returned 401 Protected by Vercel Authentication on 12 attempts. Both sandbox endpoints are now disabled to stop useless retry loops; the live Production webhook remains enabled. Stripe's live account still has a past-due liveness requirement and address-mismatch verification error, with payouts disabled. The Preview Auction House rendered the seeded market listing, My Bids and History empty states correctly; the synthetic recipient had no settled auctions, so this did not validate completed-history rendering of the local Won/Lost fix.

Vercel's scheduler had no Production `CRON_SECRET`, so the protected maintenance routes would fail closed. With owner approval, I generated and saved a sensitive Production-only secret; no value is recorded here. Vercel confirmed a new deployment is needed. The current Production deployment was not redeployed, and scheduled jobs will remain inactive until a reviewed Production release contains the cron configuration and handlers. The live deployment details also showed Vercel Functions in `iad1` and Neon Production in AWS `us-east-2`; the branch now configures Vercel's matching `cle1` region for Preview validation. Both cron handlers request up to 300 seconds, the Hobby Fluid Compute limit; actual settlement latency remains unmeasured.

### Latest local verification — October 13

The follow-up changes pass `npm run verify` (TypeScript, ESLint and Prettier). Five relevant suites pass individually: auction server (15), marketplace component (8), guild server (4), card detail modal (28) and artwork overrides (9), 64 tests total. The one-shot `npm test` attempt spawned 145 Windows workers; 50 suites/318 tests passed and 95 failed before tests imported because sandbox temporary transform files disappeared (`ENOENT`). This is an environment-level aggregate runner failure also observed earlier, not evidence that all 95 suites failed assertions. At the time of this entry, the commit and Preview deployment were still pending; see the resolved validation below.

Follow-up resolved: commit `bc0ced8` was pushed on `codex/overnight-quality-audit`. Vercel deployment `dpl_5CTDFpFLqYAJHzbnp8Rqz6Ps39DS` reached Ready for that exact SHA; its configured Functions region is `cle1`, the Cleveland region corresponding to Neon Production's AWS `us-east-2`. The audit Preview branch and isolated database remain separate from Production. A fresh signed-in Preview browser check showed the main 3v3 collection picker exits loading and lists usable copies. A complete synthetic bot battle selected a three-card deck, rendered all three quiz rounds, accepted answers, resolved combat and displayed `Victory!`, final score `3780 to 3140`, and `+140 wikicoins`. No real account or currency was involved. This closes rendered picker/basic bot-match acceptance, not full tactical challenge/group battle or scale/load acceptance. No Production deployment was created.

### Bounded auction dashboard — October 13

The user-bid dashboard previously returned every active and settled auction row for a user, including nested card details, on every load. It now returns at most 24 active bids and 24 settled history rows per request. Both lists have independent keyset cursors; active bids follow `(expiresAt ASC, id DESC)` and history follows `(updatedAt DESC, id DESC)`. Exact total counts preserve the tab labels, while load-older buttons append records independently from My Bids, Won and History. The history query selects only the caller's latest bid for each auction, not the full bid ledger. Cursor payloads are length-checked and validated before becoming Prisma filters.

Validation: the focused auction-server and marketplace suites pass (28 tests), `npm run verify` passes, the full test suite passes (**1,193 tests across 145 files**), and the optimized Next.js production build completes. Commit `e1c2462ab829a8eca7818d689459f7f00eebb81f` is pushed to `codex/overnight-quality-audit`; Vercel deployment `DmMmJYyhbz4hpYCWrhgK1iQr4mbA` reached Ready for that exact SHA. Its Preview aliases are `https://wiki-decks-git-codex-overnight-quality-audit-wiki-decks.vercel.app/` and `https://wiki-decks-m9xynmozi-wiki-decks.vercel.app/`. The unique deployment URL renders the public landing page. Direct unauthenticated navigation to `/auctions` returns to the landing page, so the updated authenticated pagination controls were not visually exercised in that browser session; their server and component behavior is covered by the passing focused tests. Vercel marked custom-domain assignment as Skipped for this Preview. Counts still aggregate all matching participation for exact tab totals; under very large user histories, query plans should be measured and a maintained summary or cache considered if count latency becomes material. No schema or Production database changes were made.

### Collection set query bounds — October 13

The set screen no longer transfers every catalogue card and every owned card ID to render its overview. One parameterized PostgreSQL aggregate returns category/rarity totals and distinct-article ownership; each expanded set requests at most 60 cards with a stable `(pageviews, id)` keyset cursor. Search and rarity filters apply to expanded cards while keeping the open collection visible. The wishlist button now submits a category, and Postgres inserts all unowned cards with one `INSERT … SELECT … ON CONFLICT DO NOTHING`; it does not fetch a giant ID list to the app function. Claim calculations and reward amounts are unchanged.

Validation: `npm run verify`, full Vitest (**1,204 tests across 148 files**), the focused set server/route/UI suites (15 tests), and `npm run build` pass. No migration or Production database write is needed. The overview still aggregates the full card table on each request, and the pack draw still loads the entire catalogue; neither has representative load evidence.

### Collection sets Preview and Neon endpoint verification — October 13

Vercel deployment `F9tKugsQKHFRGLsPTmXqznm41CHs` reached Ready for exact commit `5235bd01ab875fddc10135ac17b2566883e5428a`; its unique Preview URL `https://wiki-decks-9s0dzm9i7-wiki-decks.vercel.app/` renders the guest landing page. Authenticated Collection Sets behavior still needs browser acceptance.

The Neon read-only endpoint listing mapped `ep-wispy-salad-b43s6ff8` to isolated Preview branch `br-autumn-union-b4tdw0zu` and `ep-blue-firefly-b4basz32` to Production branch `br-plain-star-b4u9jjd1`. The local ignored `.env` had pointed both runtime and Prisma migration connections at Production. Before any further local database work, both URLs and the informational `NEON_BRANCH` marker were switched to Preview; no query or mutation was run against Production. This supersedes the earlier morning note that local development was already using Preview.

Read-only `EXPLAIN ANALYZE` against Preview found the set overview aggregate took 1.45 ms over the then-current 23-card and 82-copy fixture, but read all `cards` and sequentially scanned `user_cards`; the card-page query used the `primaryCategory` index then sorted by pageviews/id, and took 1.03 ms with an empty category match. These tiny-fixture timings are diagnostic only and do not establish production capacity. The overview remains O(catalogue size) per request, and composite indexing/materialized summaries should be considered only after a representative seed and load test. No production SQL was executed.

### Exact-uniform indexed pack sampling — October 13

The first bounded sampler used a seeded cursor over randomized UUID keys and chose among the next five cards. A fixed-catalogue simulation exposed a serious gap-size bias (frequency coefficient of variation about 54% over 5,000 cards and 50,000 draws). It preserved rarity odds but did not provide acceptable card-level fairness, so it has been replaced before Production use.

Regular store, standard booster and daily PRO draws now sample distinct integer ranks from a dense slot range for each rarity. A small counter table provides each rarity's size; the seeded application sampler chooses at most the pack's total slot count without replacement, and one query resolves those ranks through the `(rarity, slot)` primary key and card ID. Small rarities return their complete bucket, preserving scarcity fallback and duplicate recycling. Card insert, delete and rarity-change triggers maintain dense ranks by compacting the final slot. The seeded rank sample eliminates fixed UUID-gap bias.

Migration `20261013140000_uniform_pack_draw_slots` was applied only to the verified Neon Preview branch after checking both `.env` hosts and `NEON_BRANCH=vercel-preview`. Read-only Preview checks confirm 23 cards map to 23 slots, no cards are missing or assigned to the wrong rarity, every slot range is dense from zero, and the real app query returns at most five candidates per rarity for a five-card pack. A rollback-only Preview transaction verified insert, same-rarity upsert, rarity transfer/compaction and delete/compaction without retaining synthetic data. A 100,000-draw fixed-catalogue statistical regression test passes. No Production schema change or deployment occurred.

Validation after replacing the biased sampler: `npm run verify` passes; full Vitest passes **1,209 tests in 149 files**; `npx prisma validate` and Preview `migrate status` pass; a clean optimized `npm run build` succeeds. Corrected code is pushed as `a8bf1670631b05beffc61889e8fa951636be86be` and Ready in audit Preview deployment `J7Ni2gj7o7faN7tK7hHcT2it49fy` at `https://wiki-decks-jnv35n6kc-wiki-decks.vercel.app/`. The public landing page rendered successfully. Production must apply the slot-table migration before any deployment containing the new query.

Earlier commit `0edb47c` is superseded by the corrected sampler. The Vercel dashboard confirms `CRON_SECRET` already exists in Production. No Production database schema or application deployment changes were made for this sampler; environment scope updates are tracked separately below.

### Bounded themed-pack sampling — October 13

The themed-pack endpoint previously loaded every card into a Vercel Function before applying its exact category match and drawing five. Cards now maintain a normalized, case-folded `categoryKeys` array with a GIN index. A transactional migration backfills the keys and installs a trigger so inserts and category refreshes stay synchronized. The endpoint asks Postgres for the exact eligible count and returns only five cards, selected by stable seeded MD5 ordering; this preserves exact case-insensitive category membership and uniform sampling without transferring a large theme pool into application memory.

Migration `20261013150000_indexed_theme_categories` was applied only to verified Neon Preview. On the 23-card Preview fixture, all stored category keys match normalized source categories, the GIN index exists, and rollback-only insert/update trigger checks passed. The themed sample query returned five candidates from a 19-card Science & Tech pool. Four route tests cover successful opening, database-bound query shape, unknown themes and too-small pools. `npm run verify`, Prisma validation, the read-only schema diff and Preview migration status pass; full Vitest passes **1,216 tests in 151 files**, and the optimized build succeeds. Commit `58d09ac` is Ready in audit Preview deployment `QsHxm95N9mebvAuYSehE3NkPDQcH` at `https://wiki-decks-q5v1s4smj-wiki-decks.vercel.app/`, and its public landing page renders. Production must apply both pack migrations before deploying this code. The small Preview fixture does not prove high-cardinality query latency; measure representative category pools and refresh write cost before launch growth.

### Direct-message inbox summaries — October 13

The inbox previously grouped the caller's latest 200 individual messages in application memory, which could hide older conversation partners and undercount unread messages when a user had more than 200 newer messages. The route now aggregates peer activity and exact unread counts in Postgres, fetches only each peer's latest message, and then batches profile lookups. Its payload is one row per conversation rather than one row per DM; it has no arbitrary 200-message cutoff. The query still reads the caller's message history to discover peers and compute unread totals, so measure it against representative accounts before considering a maintained conversation-summary table or additional index.

Validation: the route test returns 205 conversation summaries and a 247-message unread count without truncation; signed-out and database-error paths pass. The exact SQL also ran read-only against verified Neon Preview and returned one valid conversation summary without printing message contents or user IDs. `npm run verify` passes, full Vitest passes **1,212 tests in 150 files** when using a stable workspace temp directory, and the optimized Next.js build passes. Running Vitest against the sandbox's shared OS temp directory caused 98 suites to fail with missing transformed files; setting `TEMP` and `TMP` to a workspace-local temp directory resolved the environment issue. Commit `fb41ef6` is pushed and Ready in Preview deployment `GWA1xVxLkJKk38qGjAfVnvSsvYW3` at `https://wiki-decks-9dvuq6gxt-wiki-decks.vercel.app/`; its public landing page renders. Authenticated inbox UI acceptance remains open. No database migration or Production change was made.

### Global guild ranking aggregation — October 13

The guild directory and leaderboard previously ranked incomplete recent windows while fetching each candidate guild's member collection into the Vercel Function. Both now use one parameterized Postgres aggregate that computes the existing card-power plus 250-points-per-duel-win formula for every guild, applies the same score/member-count/name ordering, and transfers only the top 100 directory rows or top 20 leaderboard rows. Search stays parameterized. The exact query ran read-only against the isolated Neon Preview branch and returned five fixture guilds with safe integer scores and counts. No Production query or mutation occurred.

The aggregate still reads all owned card copies and winning duels for current guild members on each request; this fixes ranking correctness and application payload size, but not asymptotic database work. Representative query plans/load and friends pagination remain open. `npm run verify`, full Vitest (**1,217 tests across 151 files**), and the optimized build pass. Commit `d25cfb3` is Ready in Preview deployment `dpl_2C4FixpDqEcSRESXzXjCwFcU9V6c` at `https://wiki-decks-727lz5hpc-wiki-decks.vercel.app/`; its landing page renders. A direct deployment API smoke test is still blocked by Vercel Deployment Protection: the connector returned 403 and an unauthenticated request redirects to Vercel SSO. No new share link was created. No Production deployment or database write occurred.

### Bounded friends and request lists — October 13

The social graph endpoint previously loaded all accepted friendships and both sets of pending requests with nested profile data. It now returns independent 50-row keyset pages for accepted friends, incoming requests and outgoing requests. Cursor orderings are deterministic (`updatedAt`/`createdAt`, then ID); the client exposes per-list load-more buttons and appends without replacing earlier rows. Overlong cursors return 400, and signed-out requests remain 401. A two-index migration supports accepted-friend ordering.

Validation: route, server-helper and component tests cover bounded page size, exclusive cursor continuation, next-cursor generation and append behavior. `npm run verify`, full Vitest (**1,223 tests across 153 files**), Prisma validation and optimized build pass. Migration `20261013160000_friend_list_pages` is applied only to verified Neon Preview; both indexes exist, `migrate status` reports 37 migrations current, and `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` is empty. A real read-only `friendsOf` query returned one Preview fixture row without exposing identity. Production schema and application deployment are unchanged; apply the migration before deploying this code. Authenticated rendered pagination remains to be verified because Preview API calls are protected by Vercel SSO.

### Authenticated Preview acceptance and profile completion — October 13

The signed-in Preview pass covered the pack selector/reveal, exact-copy favorites and collection filter, catalogue statistics/sorting/wishlist, collection set detail, friends, messages, guild roster/chat, trade composer, auction tabs/listing composer, duel deck picker, achievements and leaderboard. A message sent to the synthetic `AuditPlayer2` fixture persisted in both its thread and inbox. Auction History is empty for this synthetic user because there are no settled auctions; the UI path renders, but Won/Lost rows and paging require suitable fixture data. The Preview catalogue intentionally has only 23 cards and does not establish production-scale performance.

The profile initially showed 28 copies against 23 catalogue cards (121% completion). `getPlayerProfile` now calculates completion from distinct card IDs while the separate card count remains a copy count. Regression coverage verifies duplicate IDs collapse. Commit `f79704f` is pushed and Ready at `https://wiki-decks-9fx7krhd7-wiki-decks.vercel.app/`; the authenticated profile now shows 19/23 (83%) and 28 owned copies. `npm run verify`, full Vitest (**1,225 tests across 154 files**), and the optimized production build pass. No Production application deployment or database migration was made for this fix.

### Final sandbox webhook probe — October 13

The isolated sandbox webhook now has a complete delivery proof: Stripe Shell ran `stripe trigger customer.subscription.updated`, and the event's endpoint attempt showed **200 OK** from the audit Preview. It was a synthetic sandbox fixture (which generated associated customer/product/price/subscription events), not a live charge. The endpoint is disabled, the URL has no bypass query, and the temporary project-wide Vercel automation secret is permanently removed. The Vercel settings confirmed “Automation Bypass removed”; no Production webhook or deployment changed.

### Card summary content cleanup — October 13

Wikipedia search snippets can contain highlight tags and HTML entities. The face cleaner now removes markup/citation markers, decodes common named and decimal/hex numeric entities, and chooses the first complete sentence even for short multi-sentence snippets. This keeps face text readable and concise while the detail inspector still fetches article text. Three helper tests pass; the WikiCard, pack reveal, and detail modal suites pass (62 tests) when Vitest's temp files are placed inside the workspace; `npm run verify` and full Vitest pass (**1,226 tests across 154 files**). The optimized Next.js production build completes. The first test attempt hit the known Windows shared-temp `ENOENT`; the full rerun with a workspace-local temp passed. Commit `6bdf223` is Ready at `https://wiki-decks-k2r6abdtb-wiki-decks.vercel.app/`; its guest carousel visibly renders the one-sentence face summary. The same rendered page shows synthetic `Reference card` fixture records, so retain the Preview-only test-data cleanup as an open item before sharing that Preview broadly. No Production code or database changed.

### Cross-instance request throttling review — October 13

Registration and credential sign-in limits still use module-level in-memory sliding windows (`src/lib/rate-limit.ts`). This is bounded per process and useful as a local guard, but limits do not coordinate across Vercel instances and may reset on cold starts. Signup also requires Turnstile, but login does not; therefore login abuse protection is weaker at scale. Replacing the guard should use a shared, atomic store with expiry and abuse-safe key cardinality; using Neon for every attempt risks adding database load to the auth hot path, so this audit records the gap rather than introducing an unmeasured database dependency. Evaluate a managed edge/WAF or shared rate-limit store before public launch and exercise distributed behavior under load.

### Neon Preview fixture cleanup — October 13

After explicit approval, the verified `vercel-preview` branch (`br-autumn-union-b4tdw0zu`; endpoint `ep-wispy-salad-b43s6ff8.c-6.us-east-2.aws.neon.tech`) was cleaned in a transaction. The inventory contained 22 synthetic `audit-fixture-*` users, 23 synthetic audit cards (18 `Reference card` plus five concurrency/set fixtures), and nine audit auctions whose foreign keys would otherwise leave rows behind; all were deleted. User/card-dependent copies, test sales, wishlists, pack-draw slots, guild/social/battle/trade records, and Stripe test purchase rows cascaded. Post-commit verification found zero users, cards, or audit auctions on Preview; the generated local Preview credential file was removed. Production branch `br-plain-star-b4u9jjd1` and Production data were not used or changed. The Ready Preview homepage now renders real Wikipedia cards (Ada Lovelace, Alan Turing, Dune) instead of fixture labels. Preview is intentionally empty for authenticated feature checks until fresh isolated test fixtures are created.

### Empty Preview runtime smoke test — October 13

Commit `5a70e11` is Ready at `https://wiki-decks-fb4188yr6-wiki-decks.vercel.app/`. The guest page loads after audit-fixture cleanup without synthetic labels. `GET /api/market/stats` returns a valid empty-state JSON payload (`activeListings: 0`, `endingSoon: 0`, every rarity count `0`, and null rarity floors). This confirms the homepage and one public database-backed API handle the intentionally empty Preview state; authenticated feature and payment acceptance still need fresh disposable fixtures.
