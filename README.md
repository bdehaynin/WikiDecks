# WikiDecks

A collectible trading card game generated from English Wikipedia articles.

Every card is a real article. Nothing about a card's stats is hand-authored —
they are **measured** from live Wikimedia API data:

| Stat    | Measured from                  |
| ------- | ------------------------------ |
| Rarity  | Pageviews in the last 30 days  |
| **ATK** | Article length in bytes        |
| **DEF** | Wikimedia articlequality model |

A page read by millions of people is a Legendary card. A long, heavily-cited
feature article hits hard and defends well. A two-paragraph stub is a Common
with almost no stats.

---

## Table of contents

- [Quick start](#quick-start)
- [Architecture](#architecture)
- [Payments and PRO](#payments-and-pro)
- [Duels](#duels)
- [How a card is measured](#how-a-card-is-measured)
  - [Rarity](#rarity--pageviews)
  - [ATK](#atk--article-length)
  - [DEF](#def--editorial-quality)
- [Project structure](#project-structure)
- [Environment variables](#environment-variables)
- [Available scripts](#available-scripts)
- [Data model](#data-model)
- [API routes](#api-routes)
- [Contributing](#contributing)
- [Known gaps](#known-gaps)
- [Attribution and licence](#attribution-and-licence)

---

## Quick start

**Prerequisites:** Node.js 20.11+, npm 10+, and either Docker or a local
PostgreSQL 14+ instance.

```bash
git clone https://github.com/bdehaynin/wiki-masters-english.git
cd wiki-masters-english

npm install
cp .env.example .env          # then edit WIKIMEDIA_USER_AGENT (see below)

docker compose up -d db       # or point DATABASE_URL at your own Postgres
npm run db:generate           # generate the Prisma client
npm run db:migrate            # apply migrations (or `npm run db:push` in dev)
npm run db:seed               # generate 25 cards from Wikipedia (~30 s)
npm run dev                   # http://localhost:3000
```

The seed creates a demo account you can sign in with:

```
demo@wikidecks.local / wikidecks-demo     (5,000 coins)
```

### You can skip the database

PostgreSQL is only needed for persistence. Without it the app falls back to
fetching a small live sample straight from Wikipedia, and every page still
works — the UI tells you it is showing live data rather than pretending the
database is empty. This is the fastest way to see the project running:

```bash
npm install && cp .env.example .env && npm run dev
```

### `WIKIMEDIA_USER_AGENT` is not optional

Wikimedia's [User-Agent policy](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy)
requires a descriptive agent containing a real contact URL or address. Requests
with a generic or absent User-Agent are answered with **HTTP 429**. If the app
reports rate-limit errors, this is almost always why.

```dotenv
WIKIMEDIA_USER_AGENT="wikidecks/0.1 (https://github.com/bdehaynin/wiki-masters-english; you@example.com)"
```

---

## Architecture

```
Browser
   │
   ▼
Next.js App Router (React Server Components)
   │
   ├── Server Components ──► src/lib/server/cards.ts      (catalogue + collection queries)
   │                     └─► src/lib/server/pack-opener.ts (deterministic pack opening)
   │
   ├── Route handlers ───► /api/cards/[title]     ──► getCardProfile()      (any article -> card)
   │                     ├► /api/packs/open-free ──► stockpiled booster     (authenticated)
   │                     ├► /api/packs/purchase  ──► coins -> UserCard     (paid, transactional)
   │                     ├► /api/collection      ──► the player's inventory
   │                     └► /api/auth/*          ──► NextAuth + /api/auth/register
   │
   ├── Auth ────────────► src/lib/auth.ts        (NextAuth, JWT sessions)
   │                   └► src/lib/auth/password.ts (scrypt hashing)
   │
   └── src/lib/wikipedia.ts   ← the only module that touches the network
             │
             ├─ Page Summary API    description + artwork
             ├─ Pageviews API       rarity
             └─ MediaWiki Action API size, references, categories, links
             │
             ▼
       src/lib/scoring.ts       pure stat math (no I/O)

       PostgreSQL ◄── Prisma 7 (driver adapter: @prisma/adapter-pg + pg)
```

### Accounts, coins and packs

Authentication is NextAuth (Auth.js v4) with a Credentials provider backed by
PostgreSQL. Passwords are hashed with **scrypt from `node:crypto`** — a
memory-hard KDF that adds zero dependencies and zero native build steps. See
`src/lib/auth/password.ts`.

Sessions are JWTs, so identifying the caller costs no database round-trip. The
coin balance is deliberately **not** in the token: it changes on every purchase,
and a stale balance in client state would show a player funds they no longer
have. The purchase route re-reads it inside the transaction.

`POST /api/packs/purchase` is the one route where money and rewards move, so it
assumes the caller is hostile:

| Defence                                         | Why                                                                                                                |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Session required (401)                          | Checked before any DB work                                                                                         |
| Seed minted server-side (`crypto.randomUUID()`) | A client that picks its own seed can re-roll until it likes the result                                             |
| `UPDATE ... WHERE coins >= cost`                | The balance check and the deduction are the _same_ statement, so two concurrent purchases cannot both succeed      |
| Everything in one transaction                   | A crash cannot take coins without granting cards                                                                   |
| `PackPurchase.seed` unique                      | Makes a replay a hard error rather than a silent double-spend                                                      |
| Duplicate slots grant new instances             | `UserCard` rows are per-copy instances, so a rolled card you already own grants another row with its own treatment |

Every pack grants one `UserCard` row per slot — duplicates are real,
tradable, craftable copies, each carrying its rolled full-art/shiny
treatment.

## Payments and PRO

Real money enters through Stripe, in two forms: one-time coin bundles and the
**WikiDecks PRO** subscription ($7.99 USD/month). The `/pro` page sells both;
every rule below lives in `src/lib/pro.ts` (pure, unit-tested) and is enforced
in the routes, never just in the UI.

| Perk                    | FREE       | PRO                              |
| ----------------------- | ---------- | -------------------------------- |
| Free-pack cooldown      | 10 minutes | 3 minutes                        |
| Daily PRO pack          | —          | 15 high-rarity cards, every 24 h |
| Daily duels             | 3          | 20                               |
| Active auction listings | 5          | 10                               |

### Money flow

1. `POST /api/stripe/checkout` creates a Checkout Session. Prices come from
   `src/lib/products.ts`, never from the request — a client that could name
   its own price would pay $0.01 for a vault. The `userId` in metadata comes
   from the session for the same reason.
2. The player pays on Stripe's hosted page. Card data never touches our
   servers.
3. Stripe calls `POST /api/stripe/webhook`, authenticated by HMAC signature
   against `STRIPE_WEBHOOK_SECRET` (the raw body is verified byte-identical;
   it is never parsed first). `checkout.session.completed` credits coins or
   activates PRO; `customer.subscription.updated` / `.deleted` move the tier.
4. The webhook is retried until it returns 2xx, so every handler is
   idempotent: coin credit wins exactly once via `CoinPurchase.stripeSessionId`
   (unique), and subscription updates just re-set the same values.

Coins and PRO status are granted **only** by the webhook. Returning from
Checkout proves a visit, not a payment — the `/pro/success` banner therefore
says "processing", not "done".

### Subscription semantics

A cancelled subscription stays `PRO` with a past `subscriptionExpiresAt` until
the paid period ends (cancel-at-period-end). Every check goes through
`isProTier`, which requires a live period — the tier string alone never
grants anything.

### Local development without Stripe

Leave the `STRIPE_*` variables unset: checkout and portal return `503` with an
explanation, and everything else works. To test webhooks end to end, use the
Stripe CLI: `stripe listen --forward-to localhost:3000/api/stripe/webhook`.

### Design rules worth knowing

**Scoring math is pure and separated.** `src/lib/scoring.ts` has no I/O. It
takes raw metrics and returns stats. The whole game's balance can be retuned
or unit-tested without touching the network.

**Cards are generated offline, read online.** Generating a card costs two HTTP
requests. Doing that during a page render would make pages slow and hammer the
Wikimedia APIs on every hit. So `npm run db:seed` builds the catalogue once;
every read path then hits PostgreSQL and is instant.

**The network layer degrades explicitly.** If the pageviews endpoint fails,
`getCardProfile` does _not_ invent traffic — the card is returned with
`degraded: ['pageviews']` and is flagged for refresh. A card never silently
lies about its stats.

**Packs are deterministic.** Every draw is derived from a single integer seed
via mulberry32, so the same seed always reveals the same cards. This is what
stops a "reveal my cards" endpoint from being re-rolled by refreshing the page.

**The server owns card generation.** Client components never compute stats.
Rarity, ATK and DEF are decided server-side only.

### Why PostgreSQL

The schema uses native enums (`Rarity`, `AuctionStatus`) and
scalar lists (`Card.categories String[]`). Prisma supports neither on SQLite
and only inconsistently on MySQL. `docker-compose.yml` provides a matching
local instance. (Trade status is deliberately a plain string — see `Trade`.)

---

## Duels

Players fight bot decks or each other on `/duels`: field a 3-card deck
(Card 1 vs Card 1, Card 2 vs Card 2, Card 3 vs Card 3), answer each round's
rarity-scaled trivia drawn from the cards' real article data, and mint coins
for the win. Combat math and quiz generation live in `src/lib/duels.ts`
(pure, unit-tested); enforcement lives in the routes.

| Rule        | Detail                                                                                        |
| ----------- | --------------------------------------------------------------------------------------------- |
| Decks       | 3 unique owned cards per side; bot draws randomly, PvP fields the 3 strongest                 |
| Quiz scale  | Questions per round by the challenger's card rarity: 1/2/2/3/4/5 (C/PC/R/SR/UR/L)             |
| Combat      | Per round: boosted challenger ATK vs opponent DEF, and vice versa; damage floored at zero     |
| Quiz boost  | +20% attack and +10 score points per correct answer                                           |
| Match score | Sum of the 3 round scores; ties break on summed card power, then stand as a draw              |
| Rewards     | Winner: 40 + 20 per rarity rank of the rarest opposing card; loser: 10; draw: 20 each, minted |
| Daily cap   | 3 duels/day FREE, 20 PRO, resetting at UTC midnight                                           |
| PvP         | Rival auto-fields their 3 strongest owned cards, shown face-up; they spend and risk nothing   |

### Trust model

- `POST /api/duels/match` verifies ownership (a catalogue id alone proves
  nothing — it is resolved through the owned copy), consumes one attempt via
  a single atomic `UPDATE ... RETURNING` (check, reset-or-increment and cap
  are the same statement), then issues quiz questions **without** answers and
  ledgers a PENDING duel.
- `POST /api/duels/submit` grades against the stored answer key, resolves in
  the same transaction that mints rewards, and replays (never re-mints) on a
  repeated submission.
- `GET /api/duels/history` and `GET /api/duels/allowance` are read-only;
  `GET /api/users/lookup?username=` resolves PvP rivals without exposing the
  user table.

---

## How a card is measured

All three formulas live in [`src/lib/scoring.ts`](src/lib/scoring.ts) and every
constant is exported and documented at its definition.

Wikipedia metrics are extremely heavy-tailed — article length spans 500 B to
1.5 MB, and pageviews span 0 to millions. Every curve is therefore handled in a
way that keeps each tier meaningfully populated.

### Rarity — pageviews

Step function over the 30-day pageview total from
`wikimedia.org/api/rest_v1/metrics/pageviews/per-article`.

| Tier       | 30-day pageviews    | Badge |
| ---------- | ------------------- | ----- |
| Common     | `< 1,000`           | `C`   |
| Uncommon   | `1,000 – 9,999`     | `PC`  |
| Rare       | `10,000 – 49,999`   | `R`   |
| Super Rare | `50,000 – 149,999`  | `SR`  |
| Ultra Rare | `150,000 – 499,999` | `UR`  |
| Legendary  | `500,000+`          | `L`   |

Legendary is the ceiling. Power bonuses climb 0/10/25/50/90/150 down
the ladder, so L lifts power far beyond raw ATK+DEF. Any card can still
roll shiny via the global 1-in-3,000 draw regardless of base rarity.

Observed reference points (11 Sep – 10 Oct 2026, en.wikipedia):
`Bessie Coleman` 13K → Rare, `DNA` 49K → Rare, `Mona Lisa` 145K → Super
Rare, `France` 271K → Ultra Rare, `Taylor Swift` 596K → Legendary,
`United States` 1.5M → Legendary. Catalogue spread is roughly C 1% /
PC 2% / R 22% / SR 49% / UR 22% / L 4%; on-demand mints of arbitrary
articles (global median in the low hundreds) fill Common/PC.

> These thresholds are calibrated against **current English Wikipedia**
> traffic, which runs an order of magnitude hotter than the French-scale
> volumes the original spec ladder assumed (under it, 255 of 271 sampled
> catalogue cards minted Legendary). Re-run `npm run cards:preview` before
> re-tuning.

### ATK — article length

`ATK = min(rarity cap, round(2000 × rarity multiplier × log10(revision bytes)))`

| Rarity     | Multiplier | Cap              |
| ---------- | ---------- | ---------------- |
| Common     | 0.25       | No recovered cap |
| Uncommon   | 0.4        | 4,000            |
| Rare       | 0.6        | 6,000            |
| Super Rare | 0.75       | 7,500            |
| Ultra Rare | 0.9        | 9,000            |
| Legendary  | 1          | 10,000           |

### DEF — editorial quality

`DEF = round(10000 × (Q-score / 100)^0.6)`

Q-score is stored on a 0–100 scale to two decimals. English Wikipedia's
LiftWing articlequality model supplies `100 × (P(GA) + P(FA))` for the same
revision used for article size. This follows the recommended blend in
`WIKIMASTERS_STATS_FORMULA.md`; WikiMasters' exact upstream blend is unknown.
Unavailable model scores use Q=25 (DEF=4,353 with the documented rounding).
The source document's example 4,352 differs by one from its stated formula.
Rarity thresholds are unchanged. Quality is fetched only at generation/refresh;
card views read stored stats. Input snapshots and statsVersion=2 make refreshes
auditable. Run `npm run cards:restat` to update legacy cards in the configured
database without changing ownership, rarity, listings, or battle snapshots.

**Power rating** (`ATK + DEF + rarity bonus`) is the headline number in the UI.
The rarity bonus mirrors how real TCG grading works: a low-stat Legendary is
still desirable.

### Re-tuning

```bash
npm run cards:preview                       # table of live stat breakdowns
npm run cards:preview -- "Taylor Swift"     # specific titles
npm run cards:preview -- --json             # machine-readable
```

Every constant is named and exported at the top of `scoring.ts` with the
observed data that justified it.

---

## Project structure

```
wiki-masters-english/
├── prisma/
│   ├── schema.prisma              Data model (PostgreSQL)
│   ├── migrations/                Versioned SQL; `db:deploy` applies them
│   └── seed.ts                    Generates the catalogue + demo account
├── prisma.config.ts               Prisma 7 config (datasource URL, migrations)
├── scripts/
│   └── preview-cards.ts           Balance-tuning CLI
├── src/
│   ├── app/
│   │   ├── layout.tsx             Providers + app shell
│   │   ├── page.tsx               Home dashboard
│   │   ├── globals.css            Design tokens, components
│   │   ├── login/page.tsx         Sign in
│   │   ├── register/page.tsx      Sign up
│   │   ├── pro/page.tsx           PRO perks, coin bundles, checkout
│   │   ├── collection/page.tsx    Collection grid + rarity/search filters
│   │   ├── pack/page.tsx          Pack hero, odds modal, reveal
│   │   ├── duels/page.tsx         Duel arena (client)
│   │   └── api/
│   │       ├── auth/[...nextauth]/  NextAuth handler
│   │       ├── auth/register/      POST: create an account
│   │       ├── cards/[title]/      Any article -> a playable card
│   │       ├── packs/open/         Deterministic pack preview (free)
│   │       ├── packs/purchase/     Buy a pack with coins (transactional)
│   │       ├── packs/free/         Free pack claim (cooldown enforced)
│   │       ├── packs/open-free/    Spend a stockpiled booster (turnstile)
│   │       ├── packs/boosters/     Read-only stockpile view
│   │       ├── packs/pro-daily/    Daily 15-card PRO pack (PRO + 24h gate)
│   │       ├── friends/            GET graph; POST request/respond/remove
│   │       ├── messages/           Friends-only whispers (GET + POST)
│   │       ├── messages/threads/   Latest conversation per partner
│   │       ├── presence/heartbeat/ Stamp lastSeenAt (online status)
│   │       ├── profile/            Caller's showcase (stats, cards, completion)
│   │       ├── users/profile/      Public showcase for leaderboards/rosters
│   │       ├── catalog/            Global encyclopedia (public)
│   │       ├── stripe/checkout/    Start coin/PRO checkout
│   │       ├── stripe/portal/      Customer Portal link
│   │       ├── stripe/webhook/     Grant coins + PRO (signature-verified)
│   │       ├── auctions/           GET board; POST: list a copy (tier-capped)
│   │       ├── auctions/bid/       Escrowed bids + proxy ceilings (anti-sniping)
│   │       ├── auctions/settle/    Close expired listings, credit sellers
│   │       ├── auctions/cancel/    Withdraw an unbid listing
│   │       ├── auctions/create/    Listing alias for trading clients
│   │       ├── cron/auctions-settle/ Timer settlement sweep (CRON_SECRET)
│   │       ├── cron/bots/          Bots' daily market round (CRON_SECRET)
│   │       ├── cron/guild-monthly-reset/ Season settlement tick (CRON_SECRET)
│   │       ├── market/stats/       Summary public, history PRO-gated
│   │       ├── market/history/     Per-card realised prices (PRO only)
│   │       ├── guilds/             GET directory (ranked); POST create/join/leave
│   │       ├── guilds/messages/    Members-only chat (GET + POST)
│   │       ├── guilds/mine/        Caller's guild + scored roster
│   │       ├── leaderboard/        Top players + top guilds (public)
│   │       ├── achievements/       Catalogue + unlock state
│   │       ├── trades/             GET buckets; POST create/respond/counter
│   │       ├── wishlist/           GET public wants; POST want/unwant
│   │       ├── users/inventory/    Public cards for the trade picker
│   │       ├── duels/allowance/     Read-only daily allowance
│   │       ├── duels/history/       Recent duels with labels
│   │       ├── duels/match/         Open duel + issue quiz (tier-gated)
│   │       ├── duels/submit/        Grade, resolve, mint rewards
│   │       ├── users/lookup/        Resolve a rival by username
│   │       └── collection/         The signed-in player's inventory
│   ├── components/
│   │   ├── wiki-card.tsx          The card
│   │   ├── rarity-badge.tsx       Tier pill
│   │   ├── booster-reveal.tsx     Animated opening (client)
│   │   ├── auth-form.tsx          Sign in / sign up (client)
│   │   ├── auth-provider.tsx      SessionProvider (client)
│   │   ├── player-provider.tsx    Coins + PRO tier (client)
│   │   ├── pack-purchase-panel.tsx  Paid pack flow (client)
│   │   ├── perk-claims.tsx        Free + daily PRO claims (client)
│   │   ├── pro-checkout.tsx       Stripe checkout buttons (client)
│   │   ├── collection-view.tsx    Inventory grid + filters (client)
│   │   ├── duels-view.tsx         Arena: picker, VS, quiz, result (client)
│   │   ├── app-shell.tsx          Sidebar, coins, session state (client)
│   │   └── wiki-card.tsx          Physical TCG card face (server)
│   └── lib/
│       ├── scoring.ts             ★ pure stat math, no I/O
│       ├── wikipedia.ts           ★ the only network-touching module
│       ├── packs.ts               Pack definitions + seeded RNG, pure
│       ├── auth.ts                NextAuth configuration
│       ├── auth/
│       │   ├── password.ts        scrypt hashing, zero dependencies
│       │   └── session.ts         getCurrentUser / getCurrentUserId
│       ├── pro.ts                 PRO tiers, limits, entitlement checks
│       ├── stripe.ts              Stripe client + catalogue (server)
│       ├── products.ts            Coin bundles + prices (client-safe)
│       ├── artwork-overrides.ts   Legal image overrides + precedence
│       ├── api-client.ts          Typed browser access to backend routes
│       ├── duels.ts               Combat math + quiz generation, pure
│       ├── card-pool.ts           Curated article pool
│       ├── card-types.ts          Types shared across the RSC boundary
│       ├── rarity-styles.ts       Tailwind-safe tier class maps
│       ├── format.ts              Number/date formatting
│       ├── cn.ts                  Class-name helper
│       ├── prisma.ts              Client singleton
│       └── server/                `server-only` modules
│           ├── cards.ts           Catalogue + collection queries
│           ├── pack-opener.ts     Seed -> cards
│           ├── duels.ts               Allowance, bot/champion drafts (server-only)
└── src/generated/prisma/          Generated client (git-ignored)
```

> Note: the app uses a `src/` directory, so the module the docs refer to as
> `lib/wikipedia.ts` lives at **`src/lib/wikipedia.ts`**. This keeps app and
> library code consistently rooted under `src/` and wired to the `@/*` alias.

---

## Environment variables

| Variable                             | Required | Purpose                                                                       |
| ------------------------------------ | -------- | ----------------------------------------------------------------------------- |
| `DATABASE_URL`                       | for DB   | PostgreSQL connection string                                                  |
| `NEXTAUTH_SECRET`                    | for auth | NextAuth signing secret (`npx auth secret`)                                   |
| `NEXTAUTH_URL`                       | for auth | Canonical app URL. Must match the served origin, or Credentials sign-in fails |
| `STRIPE_SECRET_KEY`                  | for pay  | Stripe secret key (`sk_test_...` / `sk_live_...`)                             |
| `STRIPE_WEBHOOK_SECRET`              | for pay  | Webhook signing secret (`whsec_...`) for `/api/stripe/webhook`                |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | for pay  | Publishable key (`pk_test_...` / `pk_live_...`) for checkout redirects        |
| `STRIPE_PRO_PRICE_ID`                | for pay  | Recurring $7.99 USD/month PRO price (`price_...`)                             |
| `SEED_DEMO_PASSWORD`                 | no       | Password for the seeded demo account (default `wikidecks-demo`)               |
| `CRON_SECRET`                        | **yes**  | Bearer secret for `/api/cron/*` ticks (unset halts with 503)                  |
| `CLOUDFLARE_TURNSTILE_SECRET_KEY`    | **yes**  | Bot-check secret (unset fails closed in production)                           |
| `WIKIMEDIA_USER_AGENT`               | **yes**  | Policy-compliant User-Agent. Without it the APIs return 429                   |
| `WIKIPEDIA_ORIGIN`                   | no       | Override the API host (tests/mocks)                                           |
| `WIKIMEDIA_ORIGIN`                   | no       | Override the pageviews host                                                   |
| `WIKIPEDIA_REQUEST_TIMEOUT_MS`       | no       | Per-request timeout (default 12000)                                           |
| `WIKIPEDIA_CACHE_TTL_MS`             | no       | Response cache TTL (default 6h)                                               |
| `WIKIPEDIA_MAX_CACHE_ENTRIES`        | no       | Cache size cap (default 500)                                                  |
| `WIKIPEDIA_MIN_REQUEST_INTERVAL_MS`  | no       | Minimum gap between requests (default 120)                                    |
| `WIKIPEDIA_MAX_RETRIES`              | no       | Retries on 429/5xx (default 3)                                                |

---

## Available scripts

| Script                   | Description                                         |
| ------------------------ | --------------------------------------------------- |
| `npm run dev`            | Start the dev server                                |
| `npm run build`          | Production build                                    |
| `npm start`              | Serve the production build                          |
| `npm run typecheck`      | `tsc --noEmit`                                      |
| `npm run test`           | Vitest suite (unit + mocked-tx engine/route tests)  |
| `npm run test:watch`     | Vitest in watch mode                                |
| `npm run lint`           | ESLint (flat config)                                |
| `npm run lint:fix`       | ESLint with autofix                                 |
| `npm run format`         | Prettier write                                      |
| `npm run format:check`   | Prettier check                                      |
| `npm run verify`         | typecheck + lint + format:check                     |
| `npm run db:generate`    | Generate the Prisma client                          |
| `npm run db:push`        | Push schema straight to the database (dev)          |
| `npm run db:migrate`     | Create/apply a migration                            |
| `npm run db:deploy`      | Apply migrations (production)                       |
| `npm run db:studio`      | Prisma Studio                                       |
| `npm run db:seed`        | Generate 25 cards + the demo account                |
| `npm run cards:preview`  | Print live stat breakdowns (balance tuning)         |
| `npm run timings:report` | Median/p90 pack-opening times (`-- 30` for 30 days) |

---

## Data model

Defined in [`prisma/schema.prisma`](prisma/schema.prisma).

- **`User`** — `username`, `email`, `coins`, `avatar`, `passwordHash`. Owns
  cards, auctions, trades, guilds and pack purchases. Plus billing state:
  `stripeCustomerId`, `subscriptionTier` ("FREE"/"PRO"), `subscriptionExpiresAt`,
  `dailyProPackClaimedAt`, `lastFreePackClaimedAt` — see
  [Payments and PRO](#payments-and-pro).
- **`Card`** — one row per _article_, not per copy. Unique on `wikiTitle`.
  Holds `rarity`, `atk`, `def`, `pageviews`, `categories String[]`,
  `primaryCategory` (single collection set), plus `customImageUrl` /
  `isCustomArtwork` for the legal artwork override.
- **`CategoryRewardClaim`** — one claimed set reward per `(userId, category)`
  pair with the paid amount; the unique pair is the double-claim backstop.
- **`UserCard`** — one copy of a card in a player's collection, with
  `isFavorite`, `acquiredAt`, variant flags and escrow lock. Instance-based:
  a player may hold many copies of one card (no unique pair), so trading,
  crafting and auctions always pin `UserCard.id`.
- **`Auction`** — a listed copy, referencing `UserCard` (not `Card`) so the
  same copy cannot be listed twice. Carries the seller's `startingBid` reserve,
  the standing `currentBid`, and `highestBidderId`; settles to `COMPLETED`
  (legacy rows: `SOLD`), `EXPIRED` when bidless, `CANCELLED` on withdrawal.
- **`Bid`** — one escrowed offer: coins left the bidder's balance when the row
  was created, and outbid rows stay as the refund audit trail.
- **`MarketSale`** — per-card realised price history, written on every
  settlement; the PRO chart reads this, not the auction rows.
- **`Trade`** — a swap between two players: string `status`
  (`PENDING`/`ACCEPTED`/`REJECTED`/`CANCELLED`), notes, `resolvedAt`, and
  `offeredCards`.
- **`TradeCard`** — one exact copy per side (`UserCard` + `SENDER`/`RECEIVER`),
  unique per trade. Acceptance swaps ownership by rewriting `UserCard.userId`.
- **`Guild`** — a persistent group: unique `name`, optional `description` and
  `iconUrl` badge, `leaderId`, plus `members` and `messages`.
- **`GuildMember`** — roster row with `role` (`LEADER`/`OFFICER`/`MEMBER`),
  unique on both `(guildId, userId)` and `userId` (one guild per player).
- **`GuildMessage`** — one members-only chat message.
- **`Achievement` / `UserAchievement`** — catalogue (unique `code`) plus one
  row per unlock; awarded for founding/joining a guild, chatting, and growing
  a roster to five.
- **`PackPurchase`** — an immutable record of a paid opening: `seed` (unique),
  `cost`, `refunded` (audit column, always 0 since duplicates grant instances).
- **`PackPurchaseCard`** — which cards a purchase delivered, in slot order.
- **`CoinPurchase`** — a Stripe one-time purchase: unique `stripeSessionId`
  (webhook replay protection), `coins`, `amountCents`, `currency`.
- **`Duel`** — one 3v3 match: challenger/opponent ids and round-1 card ids,
  `PENDING`/`COMPLETED` status, total scores, optional winner, and a
  versioned `{ version: 2, rounds: […] }` envelope in `quiz` holding each
  round's pairing, keyed questions and (after submit) per-round results.
  `opponentId` is a plain string — a User id or `"BOT"` — because a foreign
  key cannot hold the sentinel, and a fake BOT user would pollute auth.

Three join tables exist beyond the base model, because without them the models
cannot function:

- **`TradeCard`** — which exact copies each side is offering (`UserCard` +
  `SENDER`/`RECEIVER` side). Without it a `Trade` carries no payload and
  cannot be fulfilled.
- **`GuildMember`** — guild membership and role. Without it a guild is
  permanently a single member.
- **`PackPurchaseCard`** — the audit trail for a purchase.

A few deliberate decisions:

- **`coins` and bids are `Int`, not `Decimal`.** The game economy has no
  fractional units, and `Int` is trivially serialisable across the RSC boundary
  (unlike `Decimal`, which needs careful handling in client props).
- **`Card.categories` is `String[]`.** Requires PostgreSQL; see
  [Why PostgreSQL](#why-postgresql).
- **Cards are one row per article.** Stats stay consistent everywhere while
  Wikipedia's metrics drift; `defAt` records when stats were last refreshed.
- **`UserCard` rows are instances, not a set.** No unique pair: one player
  may hold many copies of one card, so every pack slot grants a row and
  trades, crafts and auctions pin `UserCard.id`.
- **`passwordHash` is nullable and never enters the JWT.** Nullable so OAuth
  accounts can exist later without a local password.
- **Duel allowance is two counters, not a ledger scan.** `dailyDuelsCount` +
  `lastDuelDate` are consumed by one atomic `UPDATE ... RETURNING`: the reset
  check and the increment are the same statement, so concurrent matches cannot
  overshoot the cap. Counting `Duel` rows per day would have a read-then-write
  race under the same concurrency.

---

## API routes

### `GET /api/cards/[title]`

Turns any article into a playable card. The quickest way to inspect the scoring
engine from a browser.

```bash
curl localhost:3000/api/cards/Ada_Lovelace
curl localhost:3000/api/cards/Taylor_Swift
```

| Status | Meaning                                                |
| ------ | ------------------------------------------------------ |
| `200`  | Card returned                                          |
| `400`  | Title cannot be a card (namespace, e.g. `Special:`)    |
| `404`  | No such article                                        |
| `422`  | Exists but ineligible (disambiguation, stub, redirect) |

```jsonc
{
  "wikiTitle": "Ada Lovelace",
  "displayTitle": "Ada Lovelace",
  "description": "English mathematician and writer (1815-1852)",
  "atk": 139,
  "def": 103,
  "rarity": "SUPER_RARE",
  "power": 292,
  "pageviews": 99039,
  "degraded": [],
  "stats": { "breakdown": {/* every intermediate value */} },
}
```

### `GET /api/packs/open?packId=<id>[&seed=<seed>]` (retired)

Returns `410 Gone`. The old preview path could reach card-minting code without
authentication and is no longer available.

```bash
curl -i 'localhost:3000/api/packs/open?packId=encyclopedic-vault'
```

### `POST /api/packs/purchase`

Buys a pack with coins and persists the result. Requires a session.

```bash
curl -X POST localhost:3000/api/packs/purchase \
  -H 'Content-Type: application/json' \
  -b 'next-auth.session-token=…' \
  -d '{"packId":"frontier-pack","turnstileToken":"…"}'
```

The request body may **only** contain `packId` plus a Cloudflare Turnstile
token (issued by the widget, single-use — the client resets it after every
attempt). A client-supplied `seed` is ignored — that is deliberate, not an
oversight.

| Status | Meaning                                            |
| ------ | -------------------------------------------------- |
| `201`  | Purchased; cards are now in the collection         |
| `400`  | Unknown pack, malformed JSON, or missing bot token |
| `401`  | Not signed in                                      |
| `402`  | Not enough coins (nothing is charged)              |
| `403`  | Bot verification failed                            |
| `503`  | Catalogue is empty; run `npm run db:seed`          |

```jsonc
{
  "purchaseId": "clx…",
  "packId": "frontier-pack",
  "seed": "8639db72-0e5a-4d0b-a515-97b5ef088392", // server-generated
  "cost": 750,
  "refundedCoins": 0,        // always 0: duplicates grant new instances
  "coinsRemaining": 500,
  "downgraded": false,       // a rolled tier was unavailable
  "slots": [
    { "slot": 0, "duplicate": false, "refundedCoins": 0, "rolledRarity": "RARE",   "card": { … } },
    { "slot": 1, "duplicate": false, "refundedCoins": 0, "rolledRarity": "COMMON", "card": { … } }
  ]
}
```

### `GET /api/collection`

The signed-in player's inventory. Requires a session.

```bash
curl 'localhost:3000/api/collection?rarity=ULTRA_RARE&q=einstein&limit=50' -b '…'
```

Accepts `rarity`, `q`, `tag`, `category`, `favoritesOnly` and `limit` (capped at 200).
`q` matches title, wiki title, snippet text or collection name; `tag` matches one player tag
exactly; `category` matches one collection set (VTE `primaryCategory`) exactly.
Returns the cards (with `userCardId`, `isFavorite` and `tags`), the
distinct `userTags` and `userCollections` lists for the filter dropdowns, plus the player's live
`coins` balance, `subscriptionTier` and `isPro` (the sidebar wikicoin counter
reads those; gated routes still re-check).

Starring is `POST /api/collection/favorite {"userCardId","isFavorite"}`;
retagging is `POST /api/collection/tags {"userCardId","tags":[…]}` (whole-set
replacement, max 10 tags of 24 chars, de-duplicated). Both require ownership
and return `404` otherwise.

### `POST /api/stripe/checkout`

```bash
curl -X POST localhost:3000/api/stripe/checkout \
  -H 'Content-Type: application/json' -b '…' \
  -d '{"kind":"coins","bundleId":"coins-5500"}'
# or: -d '{"kind":"pro"}'
```

Requires a session. Returns `201` with `{ sessionId, url }` — redirect the
browser to `url`. `400` for unknown bundles, `409` if already PRO, `503` when
Stripe keys are missing. Nothing is granted here; the webhook does that.

### `GET /api/stripe/portal`

Requires a session. Returns `{ url }` for the Stripe Customer Portal.
`409` with `code: 'NO_CUSTOMER'` when the account has never checked out.

### `POST /api/stripe/webhook`

Stripe only — HMAC-signed, no session. Handles `checkout.session.completed`
(credit coins once via `CoinPurchase`, or activate PRO),
`customer.subscription.updated` (tier follows status),
`customer.subscription.deleted` (tier back to FREE), and `charge.refunded` /
`charge.dispute.created` (take back the refunded share of coins, packs or a
cosmetic, and set `users.paymentHoldAt` to block new checkouts; see
`lib/server/payment-reversals.ts`). The Stripe endpoint must subscribe to all
six events. Always test with the
Stripe CLI: `stripe listen --forward-to localhost:3000/api/stripe/webhook`.

### `POST /api/packs/free` (retired) and `POST /api/packs/pro-daily`

The legacy free route returns `410 Gone`; free packs now use the shared
stockpile endpoint below. The daily pack requires live PRO (`403` with an
upgrade hint otherwise) and a 24-hour window, returning a `PackOpening` for
the reveal animation.

### `POST /api/packs/open-free` and `GET /api/packs/boosters`

The stockpiled free booster: 1 pack accrues per 10 minutes up to 10, no cron
(the read reconciles from `lastPackRefillAt`; the clock parks at cap).
Opening spends one under optimistic concurrency, requires a Turnstile token
(`400` missing / `403` rejected), and mints 5 cards on the official drop
rates below with a guaranteed Uncommon-or-better floor. `429` when empty (with
`nextRefillAt`); the read-only view reports `{ boosters, cap, nextRefillAt }`.
When the stored anchor is missing or unusable (pre-stockpile rows), the
read persists the reconciled anchor best-effort - otherwise the timer
would reset on every reload and 0/10 could never accrue.
At 0/10 the stage swaps the Open action for a prominent PRO upgrade card
(FREE players; 3-minute refills, daily 15-card PRO pack, more duels and
auctions) with the one-time Stripe restock as the secondary action. Balance
and refill clock live in `users.freeBoosters` / `lastPackRefillAt`, written
only by spends, recharges and signup (10/10) - no login path resets them.

### WikiMasters-matched drop rates (Standard Booster, per card)

| C       | PC     | R     | SR    | UR    | L      |
| ------- | ------ | ----- | ----- | ----- | ------ |
| 71.799% | 18.78% | 6.51% | 2.41% | 0.44% | 0.061% |

These per-card rates match the WikiMasters figures documented in
`docs/wiki-masters-packs.md` §8. The Standard Booster also guarantees at least
one Uncommon or better: if all five base rolls are Common, one is upgraded to
Uncommon. That floor shifts the realized Common and Uncommon frequencies;
Rare and higher base rates are unchanged. Paid boosters keep their own
differentiated tables. Draws pull from the whole catalogue bucketed by stored
tier; an empty tier walks DOWN toward Common (flagged `downgraded`) and shortens
the pack rather than upgrading - no delivered card ever outranks its roll.

### Pack opening presentation

The reveal is a staged client animation over a server-decided `PackOpening`
(laser cut → foil tear → peek → flip stack → summary grid), so effects can
never desynchronise from what was minted. Sound lives in
[`src/lib/audio.ts`](src/lib/audio.ts): quiet original WAV effects for the
pack tear, card flip and legendary sting plus an ambient loop for the
sequence, all honoring the settings mute switch live and stopping when the
tab is hidden. A Legendary top card earns the dramatic
treatment: golden aura, slow 1.6s flip, pre-flip stage shiver, expanded
focus and the sting (all motion-safe for reduced-motion players).

### Pack opening timings

Every pack-opening route (`open-free`, `open-themed`, `purchase`,
`pro-daily`, `monthly`) is wrapped in `timedRoute`
([`src/lib/server/request-timing.ts`](src/lib/server/request-timing.ts)).
Each response carries a `Server-Timing` header (phases `guard`, `draw`,
`finish`, and `stream` for streamed themed packs), and each call is saved to
`request_timings` for 30 days after the response is sent. Vercel Hobby keeps
logs for only an hour, so this table is the record. Run
`npm run timings:report` against production to see median, p90 and max per
route.

### Sensitive content filtering

Wikipedia exposes no content-rating API, so cards carry a stored
`isSensitive` flag computed from the article's own metadata (title, short
description, category names) at seed time and on every on-demand mint or
re-seed. [`src/lib/sensitivity.ts`](src/lib/sensitivity.ts) defines the
deterministic standard: case-insensitive word-start-anchored stems for
explicit adult/graphic terms (so `pornography` and `corpses` flag but
`Heart` and `Brain` never do), whole-word matching for short signals that
hide inside innocent words (`rape` flags assault coverage, not `rapeseed`),
per-field exemptions for known-benign technical phrases (`execution
unit`, speculative/out-of-order execution), and the article lead itself (a
clean title can sit above a graphic body). The same matcher also judges
the picture itself: [`getFilePageCategories`](src/lib/wikipedia.ts) reads
`prop=categories` on the image's `File:` page (Commons-first, local wiki
on a miss) from the `pageimage` filename, and either source flags the card
(logical OR) — skipped when the card has no Wikipedia-sourced art or a
legal artwork override. The lookup is seed/mint-time only (renderers read
the stored flag) and degrades to the article-only verdict on failure, so a
metadata outage never blocks minting. Rendering is double-gated: the
account blur switch (on by default — uncheck in settings to show sensitive
artwork) AND the flag must both hold, with a
per-card "Click to reveal" peek that never opens the details modal.

### Card detail text

Card faces use a cleaned short summary in the two-line body. The details
inspector fetches article text from `GET /api/cards/summary` when opened,
keeping catalogue, collection and pack payloads compact. Pack reveals do not
replace the summary with a wall of article text.

### Notification bell polling

`GET /api/notifications` aggregates outbids, requests, offers, challenges,
invites and wishlist lots. The bell polls every 45s, accelerating to every 5s
on `/auctions` and `/marketplace`. Polling waits for each request to finish,
pauses in hidden/offline tabs, and refreshes when the page becomes visible or
online again. Multiple visible tabs still poll independently; push fan-out is
a later scale step.

### Friends, messages, profile, catalog

- `POST /api/friends/request {"userId"}` — `201` pending, or auto-accepts a
  reverse pending (`200`). `400` for self/missing, `409` for duplicates,
  revived to `PENDING` after a rejection.
- `POST /api/friends/respond {"friendshipId","action":"ACCEPT"|"REJECT"}`
  (addressee only) and `POST /api/friends/remove` (either side).
- `GET /api/friends` — mutual roster with online status (heartbeat within
  10 min) plus incoming/outgoing pendings.
- `GET` + `POST /api/users/block` (`{"userId","blocked"}`): while either player
  has blocked the other, no message, challenge or friend request passes between
  them; blocking also ends the friendship and pending trades.
- `GET` + `POST /api/messages` (`?with=`, thread oldest-first with read
  receipts) and `GET /api/messages/threads` — friends-only both ways.
- `GET /api/profile` (self) and `GET /api/users/profile?userId=` (public) —
  lifetime stats, top-5 showcase, catalogue completion %.
- `GET /api/wishlist?userId=` — public wanted-article list behind the
  profile Wishlist tab; `POST /api/wishlist/want` and
  `POST /api/wishlist/unwant` (`{"cardId"}`) curate it (signed-in, idempotent).
- `GET /api/catalog` — public encyclopedia with rarity counts, `q` and
  `rarity` filters.

### Category collections (`/collection/sets`)

Every card belongs to exactly one set, resolved at seed time: the card's
best navigation template first (`lib/categories/navbox.ts` — real navboxes
detected by `{{Navbox}}`/`{{#invoke:navbox}}` usage, ranked by member
pageviews), falling back to its most popular non-maintenance Wikipedia
category (`lib/categories/popular.ts`). The winning set name lands in
`Card.primaryCategory`, so `GET /api/collections/sets` and
`POST /api/collections/claims` work unchanged whatever the source.
Completing a set (`owned == total`) unlocks a wikicoin reward of
`total × 100 × multiplier(rarest rarity)` (1x Common … 5x Legendary), claimed
once via `POST /api/collections/claims {"category"}` — the unique
`(userId, category)` pair turns double submits into `409`, and the wikicoins
land in the same transaction, immediately spendable in the Auction House.
`GET /api/collections/sets` returns every set with progress, reward, claim
state and card previews (unowned render as silhouettes).

### `POST /api/auctions` (and `/api/auctions/create`)

```bash
curl -X POST localhost:3000/api/auctions/create \
  -H 'Content-Type: application/json' -b '…' \
  -d '{"userCardId":"…","startingBid":100,"durationHours":72}'
```

Lists an owned copy. `201` on success; `403` with `code: 'AUCTION_LIMIT'`
past the tier cap (5 FREE / 10 PRO); `409` if the copy is already listed.

### `GET /api/auctions`

Board query: `?mine=1`, `?rarity=`, `?q=` (title, wiki title, snippet or
collection name) and `?sort=` — `ending` (default), `recent` (newest first),
`lowest` / `highest`
by effective price (standing bid, reserve while unbid; ties break on expiry).
Legacy values `new`, `price_asc`, `price_desc` still map.

### `POST /api/auctions/bid`

```bash
curl -X POST localhost:3000/api/auctions/bid \
  -H 'Content-Type: application/json' -b '…' \
  -d '{"auctionId":"…","amount":150,"maxBid":300}'
```

Escrowed bidding: the amount leaves the bidder's balance immediately and the
previous highest bidder is refunded in the same transaction. Opening bids must
meet `startingBid`; later bids must raise by at least +1 and +5%, whichever
demands more. An optional `maxBid` registers a proxy ceiling that
auto-defends later bids up to that amount (you only ever pay the minimum to
lead). The top bidder can raise their own bid and pays only the difference; with
`amount` at the current price, `maxBid` changes just their ceiling. A bid in the last 10 seconds extends the clock a minute out
(anti-sniping); the result reports `extended` and `proxyDefended`. `201` on
success; `402` for insufficient wikicoins, `409` when too low (`minimum` in
the body), outpaced (`OUTPACED` - the board moved mid-bid), or a malformed
ceiling, `410` once the clock runs out, `403` on your own listing.

### `POST /api/auctions/settle`

Closes expired `ACTIVE` listings: ownership moves to the highest bidder, the
seller is credited, and a `MarketSale` row records the realised price.
Bidless listings expire with no movement. Omit the body to settle every due
listing (the marketplace page does this on load); pass `{"auctionId":"…"}`
for one. Permissionless apart from sign-in, and idempotent: every terminal
write is conditional on `ACTIVE`, so a double tick or a settle-vs-buyout
race pays at most once. `GET|POST /api/cron/auctions-settle` runs the same
sweep on a timer (requires `CRON_SECRET`, 503 without it).

### `GET /api/market/history`

Per-card (or global) realised prices from `market_sales` with
count/avg/min/max aggregates — PRO only (`401` signed out, `403` FREE tier).
Powers the price-history chart in the bidding modal.

### `GET /api/market/stats`

Public summary: live counts, per-rarity floor prices, listings ending soon.
`?detail=1` adds 30-day sold volume, average/min/max realised prices and
recent sales — PRO only (`401` signed out, `403` FREE tier).

### `GET /api/leaderboard`

Public. `players` is the all-time Hall of Fame (collection power plus a bounty
per duel won, ranked in one SQL query and reused for a minute), `guilds` the
guild board, `weekly` the weekly players board with the signed-in viewer's
standing, and `ladder` this month's ranked Wiki Battle ladder (top 50 by
rating, the viewer's own row, and last month's top three). `weekly` and
`ladder` are `null` when they fail to load; the other boards still return.

Ranked ladder rules (`src/lib/battle-rating.ts`): every finished Wiki Battle
with at least one attack is rated with Elo (K 40 for a player's first ten
battles of the season, then 24). Seasons are UTC calendar months; a player's
first battle of a season starts them at last season's rating pulled halfway
back to 1,000. The same two players count up to three times per season. The
result is stored on the battle (`wiki_battles.rating`) and rows live in
`battle_ratings`.

### `GET /card/<id>`

Public share page for one card, with a generated 1200×630 Open Graph image at
`/card/<id>/opengraph-image` so links unfurl as the card. The middleware lets
exactly these two paths through for signed-out visitors.

### `POST /api/guilds/create`

```bash
curl -X POST localhost:3000/api/guilds/create \
  -H 'Content-Type: application/json' -b '…' \
  -d '{"name":"Lore Keepers","description":"We read so you bleed."}'
```

Founds a guild with the caller as LEADER (`201`). `409` when already in a
guild (`ALREADY_IN_GUILD`) or the name is taken (`NAME_TAKEN`). Joining is
`POST /api/guilds/join {"guildId":"…"}`, leaving is `POST /api/guilds/leave`
(no body — one guild per user). A departing leader passes command to the
longest-standing member; the last member out disbands the guild.

### `GET` & `POST /api/guilds/messages`

Members-only guild chat: `?guildId=…` lists the latest 50 messages
oldest-first (`&before=ISO` pages backwards); posting takes
`{"guildId","content"}` (1–500 chars). Both return `403` for non-members.

### `POST /api/trades/create`

```bash
curl -X POST localhost:3000/api/trades/create \
  -H 'Content-Type: application/json' -b '…' \
  -d '{"receiverId":"…","senderCardIds":["…"],"receiverCardIds":["…"]}'
```

Proposes a swap pinning exact owned copies (1–6 per side), optionally with
wikicoin stakes (`senderCoins`/`receiverCoins`, whole non-negative numbers).
`201` on success; `409` for stale ownership, auction-locked cards, duplicate
holdings, or an uncovered sender stake.
Answering is `POST /api/trades/respond {"tradeId":"…","action":"ACCEPT"}` —
ACCEPT atomically swaps ownership, moves both coin stakes, stamps ACCEPTED,
and cancels rival pending trades plus live auctions on those copies.
Countering is `POST /api/trades/counter` with the same body plus `tradeId` —
only the receiver may counter, back to the same partner; the original is
rejected with the counter note and a fresh trade goes out with swapped roles.
`GET /api/trades` returns incoming/outgoing/history buckets.

### `POST /api/duels/match`

```bash
curl -X POST localhost:3000/api/duels/match \
  -H 'Content-Type: application/json' -b '…' \
  -d '{"challengerCardIds":["…","…","…"],"opponent":{"type":"bot"}}'
# or: -d '{"challengerCardIds":["…","…","…"],"opponent":{"type":"player","userId":"…"}}'
```

Opens a 3v3 duel and issues per-round quizzes (answers stripped). `201` with
the duel id, the three round pairings with question counts, and remaining
allowance. `400` for a malformed deck, `403` for cards you do not own (or
duelling yourself), `404` for unknown opponents, `409` for duplicate deck
cards or a rival short of 3 cards, `429` past the daily cap, `503` on a
catalogue too small for 3v3.

### `POST /api/duels/submit`

```bash
curl -X POST localhost:3000/api/duels/submit \
  -H 'Content-Type: application/json' -b '…' \
  -d '{"duelId":"…","answers":[[0],[2,1],[2,0,1]]}'
```

Grades each round against the stored key, resolves all three rounds plus the
match total, and mints rewards in one transaction. Replays return the stored
outcome (with per-round breakdown) without paying twice. Only the challenger
may submit (`403` otherwise).

### `GET /api/duels/history` and `GET /api/duels/allowance`

Recent duels (opponents and cards resolved to labels, `limit` capped at 50)
and a read-only view of today's remaining allowance. Both require a session.

### `GET /api/users/lookup?username=...`

Resolves a rival for PvP challenges (`404` when unknown). Session required;
returns only id and username, so it cannot enumerate the user table.

### `POST /api/auth/register`

```bash
curl -X POST localhost:3000/api/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","username":"you","password":"at-least-8-chars"}'
```

Returns `201` with the created user, `400` for invalid input (or a missing bot
token), `403` for a rejected bot challenge, `409` if the
email or username is taken, or `429` past the per-IP registration budget
(10 attempts / 10 minutes, with a `Retry-After` hint). New accounts start
with **0 wikicoins** and a full 10-pack stockpile.

All other auth endpoints (`/api/auth/signin`, `/api/auth/session`,
`/api/auth/callback/*`, `/api/auth/signout`, `/api/auth/csrf`) are NextAuth's.
The UI lives at `/login` and `/register`.

---

## Deployment

Production is Vercel + managed PostgreSQL (Supabase or Neon) + Stripe. The
app is stateless apart from the database: sessions are JWTs, sign-in and
registration rate limits are counted in Postgres (`rate_limit_hits`) so they
hold across instances, and Wikipedia caches are per-process.

### 1. Database (Supabase / Neon)

Create a PostgreSQL database and copy its connection string. It must be a
real PostgreSQL instance: the schema uses native enums and scalar lists,
which SQLite/MySQL cannot serve.

```bash
# Against the production database (DATABASE_URL pointing at Supabase/Neon):
npm run db:deploy    # applies prisma/migrations in order — no resets, ever
npm run db:generate  # refresh the client (CI does this implicitly via build)
```

Seed **only** for a first launch, never against a live player base:

```bash
npm run db:seed      # catalogue + demo account + achievements; refuses
                     # non-empty databases unless SEED_DEMO_PASSWORD is set
```

### 2. Environment variables

Set these in the Vercel project (Production + Preview as appropriate).
`DATABASE_URL` is the only one Prisma, NextAuth and Stripe all indirectly
depend on — a bad value fails the build fast rather than at 3 a.m.

| Variable                             | Required | Notes                                                                                                                   |
| ------------------------------------ | -------- | ----------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                       | Yes      | Supabase/Neon pooled connection string (`?schema=public`).                                                              |
| `NEXTAUTH_SECRET`                    | Yes      | 32+ random bytes. Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.              |
| `NEXTAUTH_URL`                       | Yes      | Production origin, e.g. `https://wikidecks.example.com`. Sign-in fails on mismatch.                                     |
| `STRIPE_SECRET_KEY`                  | Yes      | `sk_live_…` for production.                                                                                             |
| `STRIPE_WEBHOOK_SECRET`              | Yes      | Signing secret of the webhook below (`whsec_…`).                                                                        |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Yes      | `pk_live_…`.                                                                                                            |
| `STRIPE_PRO_PRICE_ID`                | Yes      | Recurring $7.99 USD/month PRO price (`price_…`).                                                                        |
| `WIKIMEDIA_USER_AGENT`               | Yes      | Descriptive UA with contact, e.g. `wikidecks/1.0 (https://your.domain; you@domain)`. Generic UAs get HTTP 429 upstream. |
| `SEED_DEMO_PASSWORD`                 | No       | Only for first-launch seeding; leave unset afterwards.                                                                  |
| `WIKIPEDIA_*`                        | No       | Timeouts, cache TTL/size, retry counts — defaults in `.env.example` are sane.                                           |

### 3. Stripe webhooks

```bash
# Local testing only: use the signing secret printed by this listener.
stripe listen --forward-to localhost:3000/api/stripe/webhook
```

For hosted deployments, register a persistent Stripe webhook endpoint at
`https://wiki-decks.com/api/stripe/webhook`. Subscribe to
`checkout.session.completed`, `checkout.session.async_payment_succeeded`,
`customer.subscription.created`, `customer.subscription.updated`,
`customer.subscription.deleted`, `invoice.paid`, and `invoice.payment_failed`.
Use API version `2026-09-30.endive`, matching the installed SDK. Store that
endpoint's signing secret as `STRIPE_WEBHOOK_SECRET` in Vercel and redeploy.

The handler verifies signatures and makes purchase retries idempotent with
unique `stripeSessionId` records. Test with Stripe test-mode keys and test
cards in an isolated test database; test cards do not work in live mode.
Before accepting real payments, switch the API key, price ID, and webhook
signing secret together to their live-account equivalents. Confirm delivery
and entitlements after a successful checkout, including a replay and renewal.

### 4. Vercel project settings

- Framework preset: Next.js. Build command: `next build` (default).
- The build runs `lint` + `typecheck` via `next build`'s defaults plus
  `npm run verify` in CI — keep all three green.
- No persistent filesystem is used; uploads/avatars are remote URLs only.

### 5. Post-deploy checklist

- [ ] `GET /api/market/stats` returns a summary (DB reachable).
- [ ] Register + login flow works (`NEXTAUTH_URL` matches the origin).
- [ ] Stripe test purchase credits coins (webhook verified, 2xx).
- [ ] `npm run db:seed` was run exactly once (catalogue non-empty).

---

## Contributing

### Getting set up

```bash
npm install
cp .env.example .env      # set WIKIMEDIA_USER_AGENT to your own address
docker compose up -d db
npm run db:generate && npm run db:push && npm run db:seed
npm run dev
```

### Before opening a pull request

```bash
npm run verify    # typecheck + lint + format:check
```

CI runs the same command. All three must pass.

### Conventions

- **Two-space indent, single quotes, semicolons, 100-column lines.** Prettier
  owns formatting — do not hand-format. Run `npm run format`.
- **Import order:** `@/` alias only, no deep relative paths (enforced by ESLint).
- **Naming:** components and types are `PascalCase`; functions and variables
  are `camelCase`; Prisma models are singular `PascalCase`.
- **Comments explain _why_, not _what_.** Match the surrounding density; the
  scoring and networking modules are heavily commented because their decisions
  are non-obvious.

### Changing the schema

```bash
npm run db:migrate      # creates a migration and applies it
npm run db:deploy       # applies pending migrations (CI / production)
```

`prisma/migrations/` is committed. Use `db:push` only for throwaway local
databases — it skips migration history, which makes it impossible to roll back.

### Adding a card

1. Add the article title to `src/lib/card-pool.ts`.
2. Run `npm run db:seed` to generate it.
3. Check the numbers look sane with `npm run cards:preview -- "<title>"`.

The title must be a substantial main-namespace article. Disambiguations, stubs
under 500 bytes and namespace pages are rejected automatically.

### Touching the purchase route

`POST /api/packs/purchase` moves coins. Before changing it, re-verify with a
live database:

- an unauthenticated request returns `401`
- a request with `coins < cost` returns `402` **and leaves the balance alone**
- a body containing `seed` is ignored; the response seed is a server UUID
- a duplicate roll is skipped and refunded, never inserted twice
- `PackPurchase` gains exactly one row per successful purchase

The invariant to protect is that coins and cards always move together. Any
change that splits them across two transactions reintroduces the
"charged but unrewarded" bug.

### Changing the stat formulas

Edit `src/lib/scoring.ts`, then re-validate against live data:

```bash
npm run cards:preview
```

Check that DEF still discriminates and every rarity tier is still reachable.
Update the formulas in this README and the table in the home page so the docs
never drift from the code.

### Being a good API citizen

This project depends on Wikimedia's free infrastructure.

- Keep `WIKIMEDIA_USER_AGENT` in your `.env` pointing at **your** real contact.
- Do not raise `WIKIPEDIA_MIN_REQUEST_INTERVAL_MS` to "go faster". Lowering it
  risks getting the whole IP throttled, which hurts every other open-source
  project on the same host.
- Never add a feature that generates cards inside a page render.

---

## Known gaps

Deliberately not built yet, so nobody mistakes them for oversights:

- **Duplicate card copies are real rows.** `UserCard` has no unique pair:
  every pack slot grants an instance, and trades, crafts and auctions pin
  `UserCard.id`. `PackPurchase.refunded` stays as an audit column and
  records 0.
- **Legacy free-mint endpoints are retired.** `/api/packs/open` and the old
  `/api/packs/free` handler return `410 Gone`; pack contents and ownership are
  granted only through the current authenticated pack flows.
- **JWT sessions are revoked per account, not per device.** Deleting an
  account or resetting its password ends every session it had
  (`users.sessionsValidFrom`). There is no list of sessions, so one stolen
  cookie cannot be ended alone and otherwise lasts until it expires (30 days).
- **Authentication rate limits fail open.** Registration and sign-in limits
  are counted in Postgres across instances (`lib/server/shared-rate-limit.ts`),
  with the per-instance limit as a first check. If the shared count errors,
  only the per-instance limit applies. Edge-level abuse controls are still
  worth adding before public growth.
- **Account emails need Resend in Production.** Email verification and
  password reset send through Resend (`RESEND_API_KEY`, `EMAIL_FROM`). Without
  them, Preview and local development log the email, link included, to the
  server console; Production logs an error and sends nothing. Verification is
  not required to play or to buy.
- **Seller details gate Production sales.** `src/lib/legal.ts` holds the
  seller identity shown on `/legal/*`. While a required field is empty,
  Production checkout answers `503 PURCHASES_PAUSED` even with
  `PAYMENTS_ENABLED=true`. Every coin or booster checkout also needs the
  current Terms of Sale accepted (`SALES_TERMS_VERSION`); bump that constant
  when the sale terms change so players accept again.
- **No real-money sales in Japan.** `BLOCKED_PURCHASE_COUNTRIES` in
  `src/lib/purchases.ts` lists countries that never get checkout, read from
  Vercel's `x-vercel-ip-country` header. Visitors there keep playing, opening
  packs and spending WikiCoins; buy buttons read "Purchases are not available
  in your country" and `/api/stripe/checkout` and `/api/cosmetics/buy` answer
  `403 PURCHASES_BLOCKED_IN_COUNTRY`. While sales are paused everywhere, the
  global "Coming soon" state wins. JPY is never offered or charged.
  Checkout Sessions cannot restrict the billing country, so before reopening
  add a Stripe Radar rule such as
  `Block if :ip_country: = 'jp' or :card_country: = 'jp'` (custom rules need
  a Radar plan that supports them) to catch VPN visitors with Japanese cards.
- **Auction bid history lives in `bids`, not on the row.** `Auction` tracks
  the standing bid only; every escrowed offer (including outbid ones) is a
  `Bid` row, so refunds are auditable. Realised prices accumulate in
  `market_sales` for the PRO history chart.
- **Process-local caches remain advisory.** Battle quizzes and some rate-limit
  state are cached in one process; do not rely on those caches for global
  correctness or abuse protection.
- **No automated live-database CI job or capacity run.** An isolated Neon
  Preview branch has been migrated and exercised with synthetic users for
  transaction races, auction history and completed tactical/group battles.
  Those hand-run checks do not replace repeatable CI integration coverage,
  production recovery rehearsal or representative load testing.

---

## Attribution and licence

Code is licensed under the [MIT License](LICENSE).

Wikipedia article text is available under **CC BY-SA 4.0**. Images can have
separate authors, credits and license terms, which should be checked on each
source file page. This project displays Wikimedia-hosted artwork by URL and
does not redistribute those image files in this repository.

Data is retrieved from:

- [English Wikipedia](https://en.wikipedia.org)
- [Wikimedia REST API](https://foundation.wikimedia.org/wiki/API:Policies)
- [Wikimedia User-Agent Policy](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy)
