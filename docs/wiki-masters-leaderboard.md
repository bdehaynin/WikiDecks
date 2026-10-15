# WikiMasters player leaderboard — reference documentation

Inspected on 14 October 2026 (deployment `dpl_5zgsghNovuPWzFyqKbherQkQCbwB`),
authenticated read-only session. Labels: **observed** (UI/payload/chunk string),
**inferred**, **unknown**.

## 1. Current state: maintenance (observed)

- `/leaderboard` renders a static card: `Classement` title + Medal icon +
  `Classement en maintenance` + `On répare le classement ce week-end. Il sera
  de retour très bientôt !`
- `GET /api/leaderboard` → `{"error":"Classement en maintenance",
  "maintenance":true}` — the outage is server-flagged, not just a UI stub.
- The deployed page chunk (`0dcbpvz8l.488.js`, 4.8 KB) contains **only** the
  maintenance view plus generic pull-to-refresh/avatar components: no ranking
  table, no fetch call, no scoring logic ships to the client at all.
- Nav placement (observed): `Classement` sits between `Succès` and
  `Paramètres`, Medal icon. This is the **player** board; the guild board
  (`/guild` → `Classement` tab, weekly, Monday reset) is a separate, live system
  (see `wiki-masters-guilds.md` §4).

## 2. What it is supposed to be (observed, public landing page)

Logged-out landing teaser: `Grimpez au classement — Des succès à débloquer, un
classement général et des concours réguliers.` with sample rows (`Encyclo
18 940 · MarieC 17 205 · Wolfy 15 880`, demo data). So the intended design is a
**general player ranking plus regular contests**, points-based at a ~10–20k
scale. The scoring metric behind those points is **unknown** (no definition
anywhere in the client, API, profile, or achievements).

## 3. Adjacent traces (observed)

- **Achievements** (`/achievements`, 51 entries): zero entries mention rank,
  leaderboard, season, league or podium (full-text sweep) — the board is not
  wired into achievements.
- **Profile** (`/profile` + `GET /api/my-collection/stats`, `GET
  /api/showcase`): collection-focused (counts, categories, showcase, friends);
  no rank, score, or leaderboard fields surface.
- **Community rules** (integrity only, no mechanics): multi-accounts banned when
  used to `manipuler des classements` (§4); `collusion pour fausser des
  classements, des concours ou des récompenses` banned (§6) — confirming rankings
  and contests carry rewards worth protecting, without saying what they are.
- Notification router, push types, Supabase direct reads: no rank-related
  channel, event, or table reference anywhere observed.

## 4. Unknowns (not recoverable while disabled)

1. Scoring metric (wins? collection? activity mix?), ranking cadence/seasons,
   reward table and payout path, contest formats — the entire ruleset is
   server-side and currently switched off (`maintenance: true`).
2. Whether the board shares infrastructure with the weekly guild leaderboard
   (separate cadence suggested: guild = weekly/Monday; player = **unknown**).

## 5. How to complete this document

Re-run when `GET /api/leaderboard` stops returning `maintenance: true`: capture
the response shape, the re-shipped page chunk (ranking rows, tabs/filters,
reward strings), and any season/contest dialogs. Nothing in the current client
needs revisiting — the placeholder chunk will be replaced wholesale.
