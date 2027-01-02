# WikiDecks: instructions for coding agents

Read this whole file before you change anything. Every session starts from it,
so a rule written here is a rule for every later change. Keep it short and
true: if the code and this file disagree, check with the owner, then fix
whichever is wrong.

## The product

WikiDecks (wiki-decks.com) is a collectible card game made from English
Wikipedia articles. Rarity, ATK and DEF come from live Wikimedia metrics
(`src/lib/scoring.ts`). Players open boosters, trade, run auctions, battle and
join guilds. README.md has the architecture, data model and API routes.

## Stack

- Next.js 15 (App Router), React 19, TypeScript, Tailwind 3.
- Prisma 7 on PostgreSQL. Production is Neon: the app uses the pooled
  `DATABASE_URL`, migrations use `DATABASE_URL_UNPOOLED`.
- NextAuth 4 (email and Google), Stripe (coins and PRO), Resend (account
  emails), Cloudflare Turnstile, Web Push, Anthropic API (trivia generation).
- Vercel hosts the site. Crons are in `vercel.json`. The build command is
  `npm run db:deploy && npm run build`, so a merged migration is applied to
  the production database on the next production deploy.
- `.github/workflows/catalogue-enrichment.yml` runs the daily catalogue import.

## Where things live

- `src/app`: pages, and API routes in `src/app/api/**/route.ts`. Crons are
  under `src/app/api/cron`.
- `src/components`: UI, with each test next to its file (`*.test.tsx`).
- `src/lib`: game rules as pure functions, no I/O, unit tested.
- `src/lib/server`: the database and network side of those rules.
- `prisma/schema.prisma` and `prisma/migrations` (committed).
- `scripts`: maintenance and catalogue scripts, run with `tsx`.
- `docs`, `design`: design notes and audits. `progress.md` is an old log from
  earlier agents; its rules are not current.

## Commands

```bash
npm install
npm run dev          # http://localhost:3000
npm run verify       # typecheck + lint + format:check
npm test             # vitest
npm run build        # prisma generate + next build
npm run format       # Prettier owns formatting
```

`npm run verify` and `npm test` must pass before a PR. No check runs on PRs
yet (PR #112 proposes one), so run them yourself and say in the PR that you
did.

### Database and migrations

- Create a migration with `npm run db:migrate` against a local or test
  database. Name it `YYYYMMDDHHMMSS_snake_case` like the existing ones.
- Never use `db:push` on a shared database: it skips migration history.
- A migration PR is a production change, because the deploy applies it. Say
  so at the top of the PR, and keep migrations additive where you can.
- For tests against real data, use a Neon branch, and list it in the PR so the
  owner can decide when to delete it.
- Never run seeds, scripts or SQL that write to the production database
  without the owner's yes.

## Release rules (set by the owner)

- Nothing goes to production without the owner's explicit yes. A merge to
  `main` deploys production, so merging needs that yes too.
- Work on a branch and open a PR. Do not push to `main`.
- A Preview deployment does not authorize a Production deployment.
- Rollback is a Vercel promotion of the previous production deployment. It
  also needs the owner's yes, unless the owner asked for it.

## Baseline and deployment checks

These requirements were explicitly requested by the user after an outdated
branch deployment restored obsolete theme and booster designs.

- Before making changes, fetch the latest `main` from `origin`. Do not assume
  that the current checkout or a previously successful Preview is up to date.
- Inspect the working tree and compare the current branch with the freshly
  fetched `origin/main`. Start new work from that baseline. For ongoing work,
  bring intended changes onto the latest baseline without discarding anyone's
  uncommitted work. Never silently continue on an outdated branch.
- Before deploying, fetch `main` again and verify the intended team, project,
  environment, branch, and commit. If `main` advanced, reconcile and revalidate
  the changes before publishing.
- Inspect active feature branches and Vercel Previews as well as `main`.
  The user's current design may exist only in a feature Preview. Identify
  that branch and exact deployment commit, and preserve its intended changes
  when combining work. Do not assume Production is the latest accepted design.
  The user explicitly selected the existing Production designs for the release
  on 2026-10-15. `feature/card-visual-refresh` at `cc522e2` was tested on Preview
  but its visual redesign is excluded from this release. Preserve the designs
  at Production commit `1dde849` unless the user requests a subsequent change;
  refresh live deployment and branch evidence before future work.
- Review the complete diff against current `origin/main` for unintended
  removals or regressions. Preserve the current theme, card designs, booster
  designs, and existing features except where the user requested a change.
- Before publishing a Preview, check the intended version in a local preview
  or an existing Preview of the same source, and run checks appropriate to the
  affected features. Compare appearance and behavior with the current site;
  a successful build or unit tests alone do not verify design preservation.
- After deployment is Ready, inspect the actual Preview in the browser and
  verify the current theme and affected feature flows. Clearly report any
  verification that requires a signed-in user or could not be completed.
- A Preview deployment does not authorize a Production deployment. Keep
  Production unchanged unless the user explicitly authorizes its release.

`codex/production-setup` and its deployments at `214069e` and `29a2bca` are
obsolete baselines. Do not use them as the starting point for new work.

## Product rules that are settled

Do not change these without the owner's say-so.

- **English only:** every page, button, email and legal page is in English.
  The owner may write to you in French; the site stays English.
- **No em dash:** player-facing text never uses the em dash (U+2014). Use a
  plain hyphen, a colon or a new sentence instead (owner's rule).
- **Economy:** prices, rewards, drop rates and battle balance are the owner's
  decision. Propose a change, do not build it unasked.
- **Sensitive blur:** only cards flagged as adult or very graphic violence
  blur (`src/lib/sensitivity.ts`). Do not widen it to wars, shootings or
  other news topics.
- **Bots (players run by the game):** the rules are in the header of
  `src/lib/bots.ts`. In short: they exist only when `BOTS_ENABLED=1`; they
  carry `isBot` and plain names (the old `_PNJ` ending was dropped, and players
  still cannot take a name ending in PNJ); they never bid on a player's lot,
  only buy it at the close when no player bid; they stay out of every ranking,
  reward and the battle ladder; in market price history, a player's purchase
  of a bot's lot counts, but sales between two bots and bots' last-call buys
  of players' lots do not; their market round runs once a day from a Vercel
  cron (`/api/cron/bots`); no private messages; the help text discloses them.
- **Boosters:** only the standard booster is permanent. Three themed boosters
  are on sale at a time, from a weekly rotation, with one featured.
- **Game rules live since 2026-12-17:**
  1. Wiki battle: 24 hours per turn (`TURN_MS`). The idle player loses; it
     is a draw if nobody has attacked yet. A timeout win pays like a forfeit
     win.
  2. Quick match against a bot: the player keeps the coins and gets 100 guild
     points per win (`BOT_WIN_GUILD_POINTS`).
  3. Legacy `/duels` is retired: it redirects to `/battle`, and players can
     only finish duels that were already running.
  4. The weekly guild reward goes to members who scored at least 1 point for
     the guild that week, even if they left.
  5. Leave guild sits in the guild menu at the top, with a WikiDecks dialog
     (no `window.confirm`).
  6. No Buy now (owner's decision, 2026-12-18): every lot is sold by
     auction, to players and bots alike. A Buy now request is refused with
     410 `BUY_NOW_RETIRED` (PR #172).

## Code conventions

- Prettier: two spaces, single quotes, semicolons, 100 columns.
- Imports use the `@/` alias, no deep relative paths.
- Components and types in `PascalCase`, functions and variables in
  `camelCase`, Prisma models singular `PascalCase`.
- Rules go in `src/lib` as pure functions with tests; database work goes in
  `src/lib/server`.
- Comments explain why, not what.
- Coins and cards always move together in one transaction. Re-check the list
  in README "Touching the purchase route" before changing any purchase.
- Wikimedia: keep a real `WIKIMEDIA_USER_AGENT`, do not lower the request
  interval, and never generate cards during a page render.
- No secrets or keys in the repo. `.env` is ignored; `.env.example` lists the
  variables without values.

## How we work

These rules keep many agent sessions from tripping over each other.

1. **One purpose per PR.** A PR does one task. No extras tacked on, no
   docs or refactors that the task did not ask for.
2. **At most 5 open agent PRs.** Count them before you open one:
   `gh api "repos/bdehaynin/WikiDecks/pulls?state=open"`. At 5, do not open
   another: finish, combine or ask the owner which to drop.
3. **One owner per area.** Before you start, check the open PRs for changes
   to the same files. If one exists, build on it or wait for it, and name it
   in your PR. Never open a PR that undoes another open PR.
4. **Close the loop.** After a release, check the Vercel runtime errors and
   whether the new feature is used, and report what you saw before the next
   change in that area.
5. **Subtract.** Once a month, a cleanup pass removes dead code, unused
   routes, flags, scripts and stale docs (for example the legacy duel code
   once the last running duel has ended). That PR only removes.
6. **Record lessons.** When you fix a mistake that an agent could make again,
   add one dated line to "Lessons learned" in the same PR.
7. **Rules change in their own PR.** Changes to the release rules, product
   rules or this section go in a separate PR for the owner to approve. Adding
   a lesson line is fine in any PR.
8. **Stop switches.** The owner can stop any work by saying so.
   `BOTS_ENABLED=0` turns bots off. `CATALOGUE_ENRICHMENT_ENABLED=false` pauses
   the metadata job, and the repo variable `CATALOGUE_WORKER_ENABLED=false`
   stops the daily catalogue workflow.

## Lessons learned

One line each, newest last.

- 2026-10: a deployment from an outdated branch brought back old theme and
  booster designs. Always start from a freshly fetched `origin/main`.
- 2026-12-17: four PRs landed while the seven game rules were being released
  and had to be combined by hand. Respect the open-PR cap and check
  overlapping files first.
- 2026-12-18: table-wide `UPDATE cards ...` backfills left the cards table at
  5 GB for 0.6 GB of live rows. Rewrite cards in small batches (see
  `themed-membership-backfill.ts`), never all at once, and never count all
  cards in a request (use `catalogue-counts.ts`).
- 2026-12-19: the catalogue worker role had `CONNECTION LIMIT 2`, so the pooler could not
  reopen its connection after an hour and every import run died at 60 minutes. Count the
  worker's direct lock connection and pooler turnover before limiting a role's connections.
- 2026-12-23: a conflict inside a raw query arrives as `P2010` with the real code in
  `meta.driverAdapterError`, not as `P2034`. Run transactions through `retryOnConflict`.
- 2026-12-23: Prisma's case-insensitive `equals` treats `_` and `%` as wildcards. Look players up
  by name with `sameUsername()`.
- 2026-12-23: every new window closes on Back and Escape: use `useDialogControls`, or
  `useBackToClose` for a full page panel, and never handle `popstate` by hand for it.
- 2026-12-23: a text search on cards combines `cardSearch()` with `plainMatches()`, or titles with
  accents, punctuation or two words written as one are not found.
- 2026-12-23: a query on `cards` with an OR across tables, or on a column without an index, reads
  1.8 million rows (43 s on the live site). Check its plan on the live-size table first.
- 2026-12-23: size windows with `dvh`, not `vh`: on a real phone `vh` ignores the address bar, so
  the title and the X end up off screen. Desktop emulators do not show it.
- 2026-12-23: the trigram index only narrows a `contains` search that has three letters or digits
  in a row. Check `searchesInside()` first, or "C++" and "a-ha" read the whole cards table.
- 2026-12-23: reloading a page cancels its requests, and the catch block still runs. Do not treat
  a lost answer (`answerLost()`) as proof that nothing happened.
- 2026-12-23: in a Serializable transaction, a row lock that waits still reads the database as it was
  before the wait. Code that only locks copies must also write to them, or a card can be sold while
  it is being locked into a battle (see `ownedCards` in `wiki-battles.ts`).
- 2026-12-23: a daily cap that counts rows needs the player's row locked first (`FOR UPDATE`), or
  requests finishing together all count zero.
- 2026-12-23: read a request's JSON with `readBody()`, never `request.json()`: a body of `null` or a
  null character answered 500 on 85 routes. Clean text players write with `visibleText()`.
- 2026-12-23: a copy keeps its first owner's `acquiredAt` when it is sold or traded. Do not read it as
  the day its present owner got it.
- 2026-12-23: no lookbehind (`(?<=`, `(?<!`) in code the browser loads: Safari before 16.4 cannot
  read it and every page stays blank. Match what to keep first, in a group (see `visible-text.ts`).
- 2026-12-23: `prisma migrate deploy` commits each statement on its own, with the old code still
  writing. Create the trigger that fills a new column before filling the old rows.
- 2026-12-23: Wikipedia lists a page's hidden housekeeping categories among its subjects, in alphabetical
  order. Put the subjects first before cutting the list, or a card loses its themes and sets.
- 2026-12-23: on a slow phone a form shows about 10 seconds before its code runs: a tap sent the
  password in the address, and typed text was lost. Give new forms `useEarlyTyping` and `method="post"`.
- 2026-12-23: the theme cron rebuilt four themes in one 300 s run while the catalogue import wrote
  nonstop, and was killed after the first. In a cron, do the item that must not be missed first,
  give each step a database `statement_timeout` inside the budget, and skip work done recently.
- 2026-12-23: each way of opening a pack builds its own answer, so the weekly themed packs never showed
  "New" or "World first". A new opening path calls `flagDiscoveries()` before it grants the cards.
- 2026-12-23: Prisma ends every `$transaction` after 5 s, the array form too, and undoes its work even
  if the query succeeds later. Give slow work the callback form with an explicit `timeout`.
- 2026-12-24: the X of the card details window had `tap-area` without `relative`, so its touch area
  covered the top strip of the card and touching there closed the window. Position every `tap-area`.
- 2026-12-23: a lot or battle can be closed long after its clock ran out. Date its points by `expiresAt`,
  not by the moment of closing, and call `closeEverythingDue()` before paying a week's prizes.
- 2026-12-24: given an array of thousands of values, PostgreSQL chose to read every card instead of the
  index, and the theme job timed out. Run such a query with `plan_cache_mode = force_generic_plan`
  and check the plan with the real values (see `rebuildRotatingTheme`).
- 2026-12-24: a read through the global `prisma` inside a transaction needs a second connection while
  holding one: ten at once and all of them, and the whole site, wait 15 s and fail. Pass `tx` to every
  helper called there, or call it before the transaction.
- 2026-12-24: two rewards claimed at once each read the title list and wrote it back whole, so a title
  was lost. Lock the player's row before such a write, with `FOR NO KEY UPDATE` if the transaction
  already added a row that points to the player: a plain `FOR UPDATE` deadlocks there.
- 2026-12-24: the trigram index is slow for words of one or two letters: "of" or "10" in the Catalog
  took 15 s on the live site. Ask for title starts as ranges (`titleStartsWith()`), and give any
  search over all cards a time limit with a second way to answer (`withinTime()`).
- 2026-12-24: the weekly payout ran as one Serializable transaction over every active player, so any
  coin that moved meanwhile undid it, and with 10 changes a second nobody was paid. For a job that
  writes to many players, write its marker first, pay last in one statement, and use `retryPayout`.
- 2026-12-24: asking for one card with a rare trait (`findFirst`, `LIMIT 1`) can make PostgreSQL read
  the whole cards table: opening a pack took 45 s at 7 million cards. Find the rare rows in a
  `MATERIALIZED` part first, then limit (see `checkCatalogue`).
- 2026-12-24: a database connection that drops inside a transaction can raise an error nobody hears, which
  can stop the whole server. Keep the `onConnect` listener in `prisma.ts`, and give a new pool its own.
- 2026-12-24: the live Catalog is `IndexedCatalogView` over the full index of 6.8 million articles, not
  `CatalogView`. A local database has no such index, so every local test saw the other view, and a search
  that only found the start of titles went unseen. Test Catalog changes with a small local index.
- 2026-12-24: the blur judged articles by their words, so maps and portraits blurred while a surgery
  photo did not. Judge the picture first (`pictureIsSensitive`), and test a change to the rule against
  the live cards: count what it clears and what it adds, and read both lists.
- 2026-12-25: a model writing quiz questions can mark the wrong answer (1 of 26 in the first live test). Save AI
  questions only after a second reading, not told the key, finds the same answer and no other.
- 2026-12-25: Tailwind reads `shadow-[var(--x)]` as a colour and `bg-[var(--x)]` cannot hold a gradient, so
  both draw nothing. Write `[box-shadow:var(--x)]` and `[background:var(--x)]`.
- 2026-12-26: tailwind-merge 3 is made for Tailwind 4 and read `bg-gradient-to-*` as a colour, so `cn()`
  dropped the background colour beside a gradient. `cn.ts` teaches it the old names: extend it there.
- 2026-12-26: the sidebar starts at `xl` (1280 px). Below it, tablets included, the page has a top bar and a
  bottom bar: rules for the sidebar layout use `xl:`, not `lg:`. Check 820x1180 and 1180x820 too.
- 2026-12-25: at 3 million cards, one save in tens of thousands passes the import worker's 15 s limit, and
  that single error ended whole runs (6 hours lost). Try a timed-out save again (`tookTooLong`).
- 2026-12-25: fixing how new cards are imported left some 550,000 older ones damaged. With an
  import fix, count the cards already stored that need it, and ship their repair in the same PR.
- 2026-12-26: a second job on the catalogue worker's role took one of its five connections, and the next
  import was refused at the start and gave up. Give such a job the pooled address only.
- 2026-12-26: the packs help listed the fixed rarity ladder (Super Rare 50,000+ views) while cards
  are graded on the source index's (4,600+), so every card looked mislabelled. Show players the
  ladder that mints cards (`getActiveSourceIndex().thresholds`), never the fallback one.
- 2026-12-26: a Server Component can't pass a component (an icon, any function) as a prop to a Client Component; it crashes only in the built app. Pass the icon as children instead.
- 2026-12-26: the category repair skipped cards such as Kenya, whose few kept subjects happened to come
  first by the alphabet. After a repair, count what the check still finds and read a few by hand.
- 2026-12-27: a famous person's cut-off subject list loses "births", "deaths" and "Living people", so people
  counted in contests about places and food. Ask `isPersonByCategories()`, never those names alone.
- 2026-12-27: a broad category ("Critics of...", "Mummies", "Iron Galaxy games") put film stars and air
  conditioning in themed packs. After a change to a theme rule, read its live Legendary and Ultra Rare cards.
- 2026-12-27: Next.js streams titles and canonical links into <body>, where Google ignores a canonical. Keep
  `htmlLimitedBots: /.*/` in `next.config.mjs`.
- 2026-12-27: Firefox and Safari ignore `<link rel="preload" as="fetch">` for a request the sign-in library
  makes, and ask twice. Count requests at the server in all three engines (see `early-session.ts`).
- 2026-12-27: an ordinary state update in a layout provider, before the page's code is there, makes React
  replace the drawn page with its loading screen. Load such data in `startTransition` (`auth-provider.tsx`).
- 2026-12-27: `{children}` straight inside an HTML element of a client layout makes the React inside Next.js 15.5
  redraw the whole site when that content arrives a moment late (error 418, 1 page open in 250). Wrap it in a
  `<Fragment>` (`app-shell.tsx`). Look for rare errors with hundreds of page opens, not one.
- 2026-12-28: on a short window the pack page's panel followed its contents and changed size five times in one
  opening. A row added or hidden there needs its room kept in `pack-stage-size.ts`; check 1536x703 and 360x640.
- 2026-12-28: a row with `overflow-x-auto` cuts the outline (`ring-1`) of the buttons inside it. Let the row wrap,
  or give it padding and the buttons `ring-inset`.
- 2026-12-28: Settings' "Install WikiDecks" opened a sheet that is `xl:hidden`, so on a computer it did nothing. When
  a button opens something drawn elsewhere, press it at phone and PC sizes.
- 2026-12-28: removed features stayed promised on the landing page and in rules texts. When a feature goes, search
  `src` for its name in player-facing text too, not only for its code.
- 2026-12-28: a `.panel` has a backdrop blur, so a `fixed` window drawn inside one stays shut in it and is cut off (the card
  window of a PRO pack opened from Settings). Draw windows with `ModalShell`, or give `CardDetailsModal` its `portal`.
- 2026-12-29: Wikipedia's own link list holds the boxes at the foot of a page, so Hitler "linked" to Bill Gates (both Time
  Person of the Year). Read links from the article's source (`readArticleLinks`). A busy Wikipedia search answers 200
  with only an `error`: require `query` in the schema, or an empty answer is cached as real.
- 2026-12-29: a visitor's source lived in the page's memory, so a sign-up after a reload counted as "direct". Keep what must
  outlast the page in the database (`guest_packs.source`): the privacy page promises nothing is stored on the device.
- 2026-12-29: an account request whose answer is lost may still have created the account, and a second try said "email already
  exists". After no answer, sign in first (`maybeCreated` in `auth-form.tsx`).
- 2026-12-29: Next.js 15.5 loses about 1 in 25 moves from the Catalog to the Catalog with another search: the answer
  arrives and nothing changes. Links to a card there use `stayInCatalog`. Repeat a new link 50 times, not once.
- 2026-12-29: a word search (`~*`) with `ORDER BY pageviews LIMIT` made PostgreSQL walk the cards by views: 11 s for "cat"
  against 1 s. Run it through `withinTime(query, 'textIndex')`. Titles of Super Rare and up are all read in 0.1 s
  from the rarity index, which serves words too short or too common for the text index.
- 2026-12-29: each list had its own copy of the card search, so a fix to one missed the others. A new search over all cards
  uses `rankedSearch()`, one over a player's cards, lots, wishes or a set uses `searchWithin()`, and names use `matchNames()`.
- 2026-12-29: the notification offer opens 1.2 s after any finished pack, and covered the "New packs unlocked" moment.
  Something new shown on the page after a pack must be named in `playerIsBusy()` (`notification-prompt.tsx`) and `busyAfterPack()` (`mobile-install-banner.tsx`).
- 2026-12-30: rewriting a row all players share (an achievement's text) inside each player's transaction made them wait in
  line, up to 20 s at 500 players. Read a shared row first and write it only when it changed (`catalogueRowIds`).
- 2026-12-30: a load test reported "nothing lost" while 2 of 616 new accounts never got their first pack: the grant hit
  Prisma's 5 s limit and its error is only logged. After a load test, count what each account holds, not only failed requests.
- 2026-12-31: bids ran as Serializable transactions that locked the players before the lot, so a leader raising their own
  bid at the same moment as 20 rivals froze every page for up to 5 s (deadlock). For a row many players fight over, answer
  the beaten ones before any lock, lock that row first with the value they saw in the `WHERE`, then the players by id
  (`bidOnce`).
- 2026-12-31: 1,000 open lot pages asking for the price every 2 s kept two servers so busy that a bid took 4 s. Live data
  many players watch is sent to them by one shared reader per server (`lot-watch.ts`, `useLotStream`), never asked for by
  each page on a short timer. Run `vacuum` between local load tests, and check the build passed before trusting a result.
- 2026-12-31: the streak reminder said the streak ends "about 13 hours after this email was sent", which nobody would say.
  It may be read late: name the day and time on the player's clock ("before 9 AM on Friday"), and read
  every variant aloud.
- 2026-12-31: opening ten pages asked the server 66 times, 26 of them for links nobody opened, reads that could travel
  together, or a bell read twice. Every request is paid for: link with `EarlyLink`, add small reads to `GROUPED_READS`, and
  before a poll under 15 s ask whether a stream or a push already brings the news.
- 2026-12-31: putting the layout's code in one file (27 files to 13 on Packs) made the pages ready sooner, yet the coin counter
  came 0.45 s later: the 3D pack then started just before its answer arrived. After a loading change, time when each part
  appears on a slowed phone (4x CPU, 4 Mbit/s), not only the first paint and the totals.
- 2026-12-31: a battle page asked the server every 2 s even on the player's own move against a bot, when nothing can
  change (39 reads in 90 s, now 8). A page that waits on the player asks rarely (`battleReadMs`), and a page nobody
  has touched for 20 minutes stops asking (`player-away.ts`): one forgotten tab is enough to keep the database awake.
- 2026-12-31: data leaving the database is billed ($0.09 per GB past 500 GB). The live-price loop fetched every followed
  lot 7 times a second and the Auction House list fetched up to 2,000 rows to show 60. Let the database compare, sort
  and cut, and select only the fields shown.
- 2026-12-31: testing patterns on every category of every owned card cost 100 ms of database time at each site load. Group
  and sort first, then test from the top until one passes (`collectSnapshot`).
- 2026-12-31: lists of battles read each battle's whole record (7 to 14 kB) to show one line: 210 kB for "Recent battles",
  asked once a minute by every open battle page. Take the needed fields out in the database (`battle-turns.ts`), and keep a list
  that is the same for everyone with `cachedBoard`.
- 2026-12-31: in the Large card size each card asked for its own text, 60 requests for one page of the Collection. When every
  card of a list needs something, group the asks: `articleLeads` brings 20 texts per request, those of the next cards included.
- 2027-01-01: Prisma 7 reads a required relation with a second query, so it can be `null` when the other row was deleted in
  between: skip such a row instead of failing the whole list. Its `distinct` with `take` is applied after every row was read.
- 2027-01-01: a phone just unlocked has no network for a second. A refresh that fails keeps what is on screen and tries again; it
  never swaps it for an error, and never clears the error of something the player just did.
- 2027-01-01: a callback that ends seconds later (a card fetched from Wikipedia) called the loader of the page as it was before,
  without the filter chosen since. Keep the latest loader in a ref.
- 2027-01-01: free packs write no `pack_purchases` row, only a `PACK` line in `player_activities`. Count openings there.
- 2027-01-01: `next build` lints test files too: one lint error in a test stops the deployment.
- 2027-01-01: an answer kept by Vercel's network carries the date it was made, so the pack timer read it as a wrong device clock and
  ran up to 5 minutes off. Add the `Age` header to that date (`noteServerDate`). A new list that is the same for everyone uses
  `sameForEveryone()`; never put it on an answer that depends on the player.
- 2027-01-01: a sign-in older than five minutes was checked in the database on every request, up to ten times in a grouped
  one, because only a page load can rewrite its cookie. Test requests with a cookie checked long ago too, and keep such
  a check in memory (`account-check.ts`).
- 2027-01-01: `"categoryKeys" && keys LIMIT 40` with keys from a join read the cards table from its start (41 s live), so
  each battle spent its 1.5 s limit and got no related wrong answers. PostgreSQL cannot see how common such keys are:
  turn `enable_seqscan` off for that query, and look for "timeout" among the live errors, even caught ones.
- 2027-01-01: Prisma's `_count` for a list of rows counts the whole other table first. For one row it is fine; for a list
  use `groupBy` with the ids (see `botDeckCandidates`).
- 2027-01-01: every move between pages called the middleware, a paid server call and a wait, for pages that hold nothing private.
  It is skipped for a move by a browser with a sign-in cookie (`config` in `middleware.ts`), which anyone can make up: a new page
  that draws a player's data on the server goes in its last entry.
- 2027-01-01: the pack page started three live 3D scenes only to show three still packs, and a flat cover stood in for up to 4 s on a
  phone. Resting packs are pictures drawn by the 3D engine: after a change to pack art or to `packs3d`, run
  `node scripts/pack-art/stills.mjs` (a test checks it), and keep the engine for the opening.
- 2027-01-01: a page that waits for its code before asking for its data shows it a full server answer later. Send its first request
  with the HTML (`askWithFrameScript`), with the client's exact address, and count requests: a mismatch asks twice.
- 2027-01-01: a tap timed from the tap alone looked slower after a speed-up, because the new page took taps 2.7 s sooner. Measure
  from the page's opening too.
- 2027-01-01: three text indexes over 5 million cards (titles twice, descriptions) took 1.7 GB, and two of them were read 24 times in
  all. Only `displayTitle` has one now: never search `wikiTitle` or `snippet` inside the whole `cards` table, and check
  `pg_stat_user_indexes` (size and `idx_scan`) before adding an index to it.
- 2027-01-01: every return to a page started empty and waited for the server again. A page that reads its data in the browser
  starts from `lastAnswer()` and keeps what it shows with `keepAnswer()`, and its first request is listed in `ask-on-tap.ts`. Do not
  put the player's id in what a read depends on: it arrives after the read has left, and the page asks twice.
- 2027-01-01: the home page was drawn by a server for every visitor, 1 to 2 s when none was awake. It is ready-made now (`/`), and
  `/welcome` draws it only for an address with sign-in parameters. `useSearchParams` leaves a ready-made page's content out of the
  HTML: read it in a small part of its own (`FollowAddress`). A page drawn by the server needs a `loading.tsx`, or a tap shows nothing.
- 2027-01-02: a battle question rule that reads well on ten cards gave wrong answers on others ("Australian rules football" made a
  club's country Australia). After a change to `article-questions.ts`, run it on some thousand live cards and read what changed.
- 2027-01-02: buttons reused from one question to the next kept the last right answer's green while the colour faded: a false hint.
  Give what is drawn again for a new question its own `key`.
- 2027-01-02: nobody saw script errors in players' browsers. They are now in the server log as `[page] ...` (`page-errors.ts`): read
  them after each release with the other runtime errors.
- 2027-01-02: an ended lot or battle stays open until somebody closes it, and only the Auction House page and the midnight job did: a card won
  overnight was missing for a player who opened any other page. The bell closes the player's own (`readFeed`, `due`): do the same for any new timed thing.
- 2027-01-02: React does not hear a tap made before its code runs, 2 to 5 s on a slow phone: "Open my pack" did nothing. Such taps
  are kept and given again (`early-taps.ts`). Test a page's main button the moment it shows, on a slowed phone, not after the load ends.
- 2027-01-02: two PRs each gave a neighbour `key={view.index}`; merged, React left each question's answers on the page above the
  next ones, and the tests only printed a warning. `vitest.setup.ts` fails on it now. After combining PRs, play the screens both touch.
- 2027-01-02: a card's usual price follows from its id (`botCardValue`, 60% to 150% of its rarity's), so a test with a random
  id failed 1 run in 35. In a test about prices or gift limits, pick an id whose price is known.
- 2027-01-02: cards keep only the first 20 categories, in alphabetical order, so "not in the list" does not mean "not true". Before
  offering something as a wrong answer or leaving a card out for it, ask `surelyWithout()` (`article-questions.ts`).
- 2027-01-02: requests to Wikipedia leave each server in one line (`schedule` in `wikipedia.ts`). A new card looked up after every
  pack opened filled it, and the players behind waited 5 s for the daily check-in. Work nobody waits for runs one at a time.
- 2027-01-02: with Wikipedia not answering at all, a quick match took 15 s and a card's text over 90 s, each holding a paid server. What a
  player's request asks of Wikipedia goes through `waitForWikipedia()`. Test with a Wikipedia that hangs, not only one that fails.
- 2027-01-02: the guild chest counted the week's new cards among those members still hold, so recycling took progress away. Count what
  a player did from what the action wrote (`pack_purchase_cards`, `player_activities`), not from what is left of it.
- 2027-01-02: 230 cards of the Superheroes pack were players of the Los Angeles Avengers and episodes of a British spy series: the
  check had read only its rarest cards. For a theme rule, list the categories it matches (`category_set_stats`) and read their names.
- 2027-01-02: Trade up read the whole collection again after every trade: 20 MB at 20,000 cards, and every test account was
  small. Try a page with a very large account too, and after an action change what is on screen instead of reading it again.
- 2027-01-01: "Quick match" answered after 2.5 s because the server first read nine Wikipedia pages. Work the
  answer does not need goes in `afterResponse`. A window that opens often asks for its parts in one request (`cardWindowPart`), and reads a list only when its field is used.
- 2027-01-02: the first time a window loaded with `next/dynamic` opened, the whole page behind it blinked to its skeleton. Without
  `loading` or `ssr: false`, the page's own boundary waits for the code: always give one (`{ loading: () => null }` for a window).
- 2027-01-02: one page asking to follow a lot with a null character in its id (`?lots=a%00b`) stopped live prices for everybody on that
  server, because all pages share one query. Input that joins a query shared between players must match a strict pattern first.
- 2027-01-02: Wikipedia lists an article's files alphabetically, so "the first file" was the first in the alphabet: a YouTuber on
  Minecraft, another Raphael on Mona Lisa. Order them by where the article's own text names them (`articleImagesInReadingOrder`).
- 2027-01-02: `npm audit` listed nothing for a Next.js security release two weeks old. Compare `npm view next dist-tags.backport` with
  `package.json` as well, and read the release's list of fixes.
- 2027-01-02: a trade locks the players then the cards, recycling the other way round: at the same instant PostgreSQL undid one of them and the
  player read "Could not discard the card". A transaction that moves cards or coins runs through `steadyTransaction()`, which starts over.
- 2027-01-02: a join on "the other side of a friendship" (`CASE WHEN "requesterId" = ...`) cannot use an index: PostgreSQL compared
  every wish on the site with every friend, 2.2 s per Collection page at 300 friends. Read `friendIds()` first, then `= ANY(ids)`.
  The local accounts are small: time a new query with an account of 300 friends and 5,000 cards too.
- 2027-01-02: a new bell line said "You have a spare to gift" while the guild page said "no spare": both copies were in a battle. A
  notice that leads to a button asks the same rule as the button, battles included (`battleLockedCopies`).
- 2027-01-03: `EXISTS` on the cards of collection sets made PostgreSQL look up all 17,000 of them before the 900 open lots (0.9 s live,
  instant on a local copy). `(SELECT TRUE ... LIMIT 1)` is answered lot by lot (27 ms). Time a new query on the live tables, read only.
