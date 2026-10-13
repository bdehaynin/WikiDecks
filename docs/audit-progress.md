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
- Compact card projections omit article extracts in catalog, collection, and pack source queries; pack responses preserve the sensitive-content flag. Pack and set source queries remain unbounded and require further work before a large catalogue.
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
- Runtime found missing optional `/audio/pack-open.mp3` and `/audio/bgm-ambient.mp3` assets (404); sound handling needs follow-up. Browser acceptance is partial, not all-screen approval.
- Mobile collection favorites persist after reload and filter to the correct owned copy. Browser testing exposed unfiltered totals driving the “Show more” action; the API now returns `filteredCount` separately, and the corrected browser no longer offers nonexistent remaining favorites.
- Sandbox payment testing needs a Preview-only Stripe test API key. The owner has been asked to enter it directly in Vercel (never chat). A separate Preview test webhook/secret and test PRO price still need configuring and validating after the deployment URL is available.

### Sandbox deployment preparation — October 13

The owner entered a Preview key, then chose separate names: `STRIPE_SECRET_KEY` for Production and `STRIPE_SECRET_KEY_TEST` for Preview. Dashboard metadata confirms those scopes. The follow-up code selects the test name only in Preview, rejects wrong-mode credentials, and rebuilds its cached Stripe client if the configured key changes.

- Initial audit deployment `EkykqA8Mpw8QD4URxgkbSkKWZjwi` / `wiki-decks-dxl637n9w-wiki-decks.vercel.app` is Ready at commit `2f8870e8988bb74a8020831d3f92d7598ee2e703`. Its landing renders the synthetic Preview cards: this is direct runtime evidence that the deployed application reads the isolated database.
- Stable alias advertised by Vercel: `wiki-decks-git-codex-overnight-quality-audit-wiki-decks.vercel.app`. DNS resolves; direct browser API navigation to that alias was blocked by the browser client. The unique deployment URL works. Alias delivery still needs verifying through the actual test webhook.
- Sandbox account `acct_1UPlN2K8E1nzxovc` has new monthly USD 799 price `price_1UQ5t7K8E1nzxovck309PX9i`, on the existing PRO product. Preview `STRIPE_PRO_PRICE_ID` is set to it as Config. The existing Production variable was narrowed to Production and explicitly set to verified live USD 799 price `price_1UPsVPKIdMi3SHdWkSRd3XyA`.
- New sandbox endpoint `we_1UQ5uQK8E1nzxovcqfJP72me` targets the stable audit branch `/api/stripe/webhook` with checkout, subscription and invoice lifecycle events. Its secret was saved as a Preview-only Secret in Vercel. The old sandbox endpoint still targets Production and should be disabled once the new delivery is verified. No live endpoint or key was rotated.
- The deployed `/api/auth/providers` response showed Production `wiki-decks.com` sign-in/callback URLs. `NEXTAUTH_URL` was narrowed to Production; the installed NextAuth 4 code uses the trusted Vercel forwarded host when this variable is absent. A new Preview deployment must prove the corrected callbacks.
- Payment/portal/cosmetic return URLs now accept the request origin only when it matches the deployment's own assigned HTTPS branch/deployment host; other hosts fall back to Vercel's assigned origin. Production stays pinned to its canonical URL. This prevents Preview payments returning to Production or another untrusted host.
- These environment changes require a new deployment. Sandbox Checkout, webhook delivery/replay, renewal/cancellation and account-mode alignment are still unverified at this preparation checkpoint.

Still required: remaining rendered desktop/mobile acceptance, deployed Preview environment mapping and replacement of old previews, real sandbox Checkout/webhook lifecycle validation, remaining social/message checks and complete battle sessions, bounded large-catalog pack/set queries and history pagination, and representative load testing beyond the bounded concurrency scenarios above. Do not present this checkpoint as launch approval or completed infrastructure verification.

### Checkout follow-up — October 13

- Deployment `BEmYuDH6FahKKmia12HPGKr3fQzv` at commit `130ea5d` verified Preview-local authentication callbacks and synthetic account login. Checkout reached Stripe but failed because the supplied test key belonged to the main account's shared test mode, while the configured price belongs to the separate WikiDecks sandbox. The owner reports replacing it with the sandbox key; the next deployment must verify this at runtime.
- Checkout return URLs now go to the existing `/pro` page. Added a redirect for older sessions frozen with `/pro/success`, which previously had no route. Return status says confirmation is pending rather than treating a query parameter as proof of payment.
- Billing errors now log only bounded diagnostic fields and approved account IDs, omitting raw SDK errors, headers, messages and payment objects. Six focused test files (35 tests) and TypeScript, ESLint and formatting checks pass.
- The first synthetic account may retain a customer ID from the earlier wrong-account attempt. Use the second synthetic account for a clean sandbox test; do not reset actual user billing records.

### Sandbox payment validation — October 13

- Preview deployment `FTrVdcySAgfdt57TpXxJgREYuTYR`, commit `4a73c32`, is Ready. The stable branch hostname works after normal root navigation. The corrected key created Checkout in the intended separate sandbox.
- Synthetic player 2 completed a Stripe test-card subscription for USD 799/month (`sub_1UQ6dIK8E1nzxovcv063ib1W`) and a USD 249 purchase of 1,000 wikicoins. No live charges were made. Hosted Checkout returned to Preview, and the sandbox billing portal displayed the paid invoice and correct subscription.
- Direct Stripe webhook delivery is **blocked by Vercel Authentication (401)**. The owner authorized a temporary deployment share link and replacing the existing Hobby-plan link. The share link returns a cookie-setting 307 and is unsuitable as a direct Stripe webhook URL; it was not saved in Stripe. Vercel's automation bypass mechanism is project-wide, so it was not substituted under Preview-only authorization.
- Using the temporary access cookie, the genuine paid sandbox events were signed and replayed into the deployed Preview handler twice. Subscription entitlement/expiry were correct; the coin balance changed from 100,000 to 101,000 exactly once. Missing/bad signatures and a signed wrong-mode event returned 400. This verifies deployed handler behavior, **not unattended Stripe delivery**.
- Portal cancellation scheduled service end for November 13. Replaying its actual update twice preserved PRO until the paid expiry. Renewal and final deletion are not yet exercised at runtime.
- The temporary share link was revoked after these checks; the dashboard returned to "Only people with access" and the former link returned a 302 instead of the active link's cookie-setting 307. Temporary local share-token and webhook-secret files were removed. Screenshot evidence remains in ignored `.cache/audit-sandbox-paid-portal.png` and `.cache/audit-preview-share-revoked.png`.
- Set reward claims now aggregate counts by rarity in Postgres (at most six result rows), retaining distinct owned-article checks and serializable claims. Focused tests cover large grouped counts and empty sets; nine tests and repository verification pass. Set browsing still requires pagination/aggregation work.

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
