# Wiki Masters: English

A collectible trading card game generated from English Wikipedia articles.

Every card is a real article. Nothing about a card's stats is hand-authored —
they are **measured** from live Wikimedia API data:

| Stat    | Measured from                                          |
| ------- | ------------------------------------------------------ |
| Rarity  | Pageviews in the last 30 days                          |
| **ATK** | Article length in bytes                                |
| **DEF** | Sourcing and structure (references, categories, links) |

A page read by millions of people is a Legendary card. A long, heavily-cited
feature article hits hard and defends well. A two-paragraph stub is a Common
with almost no stats.

---

## Table of contents

- [Quick start](#quick-start)
- [Architecture](#architecture)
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
npm run db:push               # create the schema
npm run db:seed               # generate cards from Wikipedia (~1-2 min)
npm run dev                   # http://localhost:3000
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
WIKIMEDIA_USER_AGENT="wiki-masters-english/0.1 (https://github.com/bdehaynin/wiki-masters-english; you@example.com)"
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
   ├── Route handlers ───► /api/cards/[title]  ──► getCardProfile()
   │                     └► /api/packs/open   ──► openPack()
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

The schema uses native enums (`Rarity`, `AuctionStatus`, `TradeStatus`) and
scalar lists (`Card.categories String[]`). Prisma supports neither on SQLite
and only inconsistently on MySQL. `docker-compose.yml` provides a matching
local instance.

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

| Tier       | 30-day pageviews |
| ---------- | ---------------- |
| Common     | `< 300`          |
| PC         | `< 3K`           |
| Rare       | `< 30K`          |
| Super Rare | `< 200K`         |
| Ultra Rare | `< 1.2M`         |
| Legendary  | `>= 1.2M`        |

Observed reference points (Oct 2026): `Racket (programming language)` 3.3K,
`Dune (novel)` 80K, `Taylor Swift` 574K, `ChatGPT` 1.8M.

> These thresholds are calibrated against **current** traffic, which is far
> lower than peak-era figures widely quoted online. Re-run
> `npm run cards:preview` before re-tuning.

### ATK — article length

```
ATK = 20 + 60 × (log₁₀(bytes) − 3)      clamped to [10, 999]
```

From `prop=info`'s `length` field (the authoritative page size in bytes).

| Article size | ATK |
| ------------ | --- |
| ~2 KB        | 38  |
| ~10 KB       | 80  |
| ~100 KB      | 140 |
| ~400 KB      | 176 |

The logarithm is what stops a 1 KB stub and a 400 KB feature from being 400×
apart, which would make 99% of cards identical.

### DEF — editorial quality

```
quality = 0.50 × norm(references,    5 →  500)
        + 0.25 × norm(categories,    2 →   60)
        + 0.25 × norm(internal links, 10 → 1400)

DEF = 5 + 245 × quality
```

Sources (all from the Action API): `<ref>` tags counted in the latest
revision's wikitext, `Category:` assignments, and links to other
main-namespace articles. References carry half the weight because sourcing is
Wikipedia's core editorial standard — it is the best available proxy for "is
this article trustworthy", which is exactly what DEF should mean.

| Article quality    | DEF  |
| ------------------ | ---- |
| stub (~5 refs)     | ~10  |
| decent (~100 refs) | ~60  |
| strong (~300 refs) | ~180 |
| exceptional (~800) | 250  |

> **Note:** an earlier revision used a saturating logarithm
> (`log₁₀(1+n) / log₁₀(1+cap)`). Measured against live data it was useless —
> every notable article scored 0.85-1.0 and nearly every card came out at DEF
> 235-250, because real articles sit in a narrow band relative to any
> "reasonable" cap. The linear ranges above are anchored to observed extremes so
> the full range is actually used.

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
│   └── seed.ts                    Generates the catalogue from Wikipedia
├── prisma.config.ts               Prisma 7 config (datasource URL, migrations)
├── scripts/
│   └── preview-cards.ts           Balance-tuning CLI
├── src/
│   ├── app/
│   │   ├── layout.tsx             App shell, header, footer
│   │   ├── page.tsx               Home dashboard
│   │   ├── globals.css            Design tokens, .card-frame, components
│   │   ├── collection/page.tsx    Collection grid + rarity/search filters
│   │   ├── pack/page.tsx          Pack selector, real odds table, reveal
│   │   └── api/
│   │       ├── cards/[title]/     Any article -> a playable card
│   │       └── packs/open/        Deterministic pack opening
│   ├── components/
│   │   ├── wiki-card.tsx          The card
│   │   ├── rarity-badge.tsx       Tier pill
│   │   ├── booster-reveal.tsx     Animated opening (client)
│   │   └── site-header.tsx        Navigation (client)
│   └── lib/
│       ├── scoring.ts             ★ pure stat math, no I/O
│       ├── wikipedia.ts           ★ the only network-touching module
│       ├── packs.ts               Pack definitions + seeded RNG, pure
│       ├── card-pool.ts           Curated article pool
│       ├── card-types.ts          Types shared across the RSC boundary
│       ├── rarity-styles.ts       Tailwind-safe tier class maps
│       ├── format.ts              Number/date formatting
│       ├── cn.ts                  Class-name helper
│       ├── prisma.ts              Client singleton
│       └── server/                `server-only` modules
│           ├── cards.ts           Catalogue + collection queries
│           └── pack-opener.ts     Seed -> cards
└── src/generated/prisma/          Generated client (git-ignored)
```

> Note: the app uses a `src/` directory, so the module the docs refer to as
> `lib/wikipedia.ts` lives at **`src/lib/wikipedia.ts`**. This keeps app and
> library code consistently rooted under `src/` and wired to the `@/*` alias.

---

## Environment variables

| Variable                            | Required | Purpose                                                     |
| ----------------------------------- | -------- | ----------------------------------------------------------- |
| `DATABASE_URL`                      | for DB   | PostgreSQL connection string                                |
| `NEXTAUTH_SECRET`                   | for auth | NextAuth signing secret (`npx auth secret`)                 |
| `NEXTAUTH_URL`                      | for auth | Canonical app URL                                           |
| `WIKIMEDIA_USER_AGENT`              | **yes**  | Policy-compliant User-Agent. Without it the APIs return 429 |
| `WIKIPEDIA_ORIGIN`                  | no       | Override the API host (tests/mocks)                         |
| `WIKIMEDIA_ORIGIN`                  | no       | Override the pageviews host                                 |
| `WIKIPEDIA_REQUEST_TIMEOUT_MS`      | no       | Per-request timeout (default 12000)                         |
| `WIKIPEDIA_CACHE_TTL_MS`            | no       | Response cache TTL (default 6h)                             |
| `WIKIPEDIA_MAX_CACHE_ENTRIES`       | no       | Cache size cap (default 500)                                |
| `WIKIPEDIA_MIN_REQUEST_INTERVAL_MS` | no       | Minimum gap between requests (default 120)                  |
| `WIKIPEDIA_MAX_RETRIES`             | no       | Retries on 429/5xx (default 3)                              |

---

## Available scripts

| Script                  | Description                                 |
| ----------------------- | ------------------------------------------- |
| `npm run dev`           | Start the dev server                        |
| `npm run build`         | Production build                            |
| `npm start`             | Serve the production build                  |
| `npm run typecheck`     | `tsc --noEmit`                              |
| `npm run lint`          | ESLint (flat config)                        |
| `npm run lint:fix`      | ESLint with autofix                         |
| `npm run format`        | Prettier write                              |
| `npm run format:check`  | Prettier check                              |
| `npm run verify`        | typecheck + lint + format:check             |
| `npm run db:generate`   | Generate the Prisma client                  |
| `npm run db:push`       | Push schema straight to the database        |
| `npm run db:migrate`    | Create a migration                          |
| `npm run db:studio`     | Prisma Studio                               |
| `npm run db:seed`       | Generate the card catalogue from Wikipedia  |
| `npm run cards:preview` | Print live stat breakdowns (balance tuning) |

---

## Data model

Defined in [`prisma/schema.prisma`](prisma/schema.prisma).

- **`User`** — `username`, `email`, `coins`, `avatar`. Owns cards, auctions,
  trades and guilds.
- **`Card`** — one row per _article_, not per copy. Unique on `wikiTitle`.
  Holds `rarity`, `atk`, `def`, `pageviews`, `categories String[]`.
- **`UserCard`** — one copy of a card in a player's collection, with
  `isFavorite` and `acquiredAt`.
- **`Auction`** — a listed copy, referencing `UserCard` (not `Card`) so the
  same copy cannot be listed twice.
- **`Trade`** — a swap between two players.
- **`Guild`** — a persistent group with a `leaderId`.

Two join tables were added beyond the base model, because without them two of
the models cannot function:

- **`TradeCard`** — which cards each side is offering. Without it a `Trade`
  carries no payload and cannot be fulfilled.
- **`GuildMember`** — guild membership and role. Without it a guild is
  permanently a single member.

A few deliberate decisions:

- **`coins` and bids are `Int`, not `Decimal`.** The game economy has no
  fractional units, and `Int` is trivially serialisable across the RSC boundary
  (unlike `Decimal`, which needs careful handling in client props).
- **`Card.categories` is `String[]`.** Requires PostgreSQL; see
  [Why PostgreSQL](#why-postgresql).
- **Cards are one row per article.** Stats stay consistent everywhere while
  Wikipedia's metrics drift; `defAt` records when stats were last refreshed.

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

### `GET /api/packs/open?packId=<id>[&seed=<seed>]`

Returns a complete opening. Same seed always yields the same cards.

```bash
curl 'localhost:3000/api/packs/open?packId=encyclopedic-vault&seed=demo'
```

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

### Adding a card

1. Add the article title to `src/lib/card-pool.ts`.
2. Run `npm run db:seed` to generate it.
3. Check the numbers look sane with `npm run cards:preview -- "<title>"`.

The title must be a substantial main-namespace article. Disambiguations, stubs
under 500 bytes and namespace pages are rejected automatically.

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

- **Authentication.** `NEXTAUTH_SECRET` / `NEXTAUTH_URL` are provisioned and the
  schema is ready, but no sign-in flow exists. The coin counter in the header is
  a placeholder, and `/collection` shows the live catalogue rather than a
  specific player's collection.
- **No pack purchase path.** `/api/packs/open` is a _preview_ endpoint. It
  exposes its seed, which is safe because the seed determines the result
  deterministically rather than being a guess. A real purchase must mint the
  seed server-side, persist it, and re-derive cards from it — never trust a
  client-supplied seed.
- **Duplicate card copies.** `UserCard` has a `@@unique([userId, cardId])`
  constraint, so a player cannot own two copies of the same card yet.
- **No auction bid history.** `Auction` tracks the current bid only.
- **In-memory caching and rate limiting.** Both are per-process. A multi-instance
  deployment needs Redis.
- **No automated tests.** `npm run cards:preview` is the manual substitute for
  testing the scoring engine; adding Vitest for `scoring.ts` is the obvious
  first step.

---

## Attribution and licence

Code is licensed under the [MIT License](LICENSE).

Article text and images belong to their respective Wikipedia contributors and are
licensed **CC BY-SA 4.0**. This project displays them via the Wikimedia APIs and
links back to the source article on every card. Card artwork is hot-linked from
Wikimedia and is not redistributed in this repository.

Data is retrieved from:

- [English Wikipedia](https://en.wikipedia.org)
- [Wikimedia REST API](https://foundation.wikimedia.org/wiki/API:Policies)
- [Wikimedia User-Agent Policy](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy)
