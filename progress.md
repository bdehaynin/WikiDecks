# Progress

## Current Goal

Rebrand to WikiDex, enforce the 7-tier rarity ladder with 3v3 L/L+ duels, and ship collection (favorites/tags/permissive search) + market (search/sorting) features plus Settings, per mission brief. Afterwards: purchase-route integration tests.

## Agent Rules

- Do not ask questions unless truly blocked.
- Make reasonable assumptions and continue.
- Work on unfinished TODOs in order.
- Mark completed TODOs with [x].
- Add new bugs, ideas, and follow-up work as TODOs.
- Run tests, lint, or build when available.
- Do not run destructive commands, force pushes, production deploys, or database resets.

## Active TODO

- [x] Rebrand: `wikidex` package name, `lib/brand.ts` source of truth + tests, layout/OG metadata, header, PRO surfaces, API messages, seed/demo identity, docs.
- [x] 7-tier rarity: `LEGENDARY_PLUS` enum + migration, thresholds (5M), power bonus 220, Uncommon label, `RARITY_CODES`, pack weights, styles + Tailwind tokens, quiz counts 1/2/2/3/4/5/5.
- [x] Collection: `UserCard.tags` + migration, favorite/tags routes, tag filter + userTags, title+snippet search, star toggles, tag editor modal, `lib/tags` + `lib/search` + tests.
- [x] Marketplace: title+snippet search, effective-price sorts (`ending`/`recent`/`lowest`/`highest`, legacy aliases) in `lib/market` + tests, rarity code chips, new dropdown.
- [x] Settings page (profile, persisted class-based theme toggle) + nav entry.
- [x] Unit tests (251 pass incl. brand/tags/search/market/L+); verify + build green, pushed to origin main.
- [ ] Add route-level integration tests for `POST /api/packs/purchase` (spend guard, refunds, 402 path).
- [ ] New pages still missing: Profile, Catalog, Friends, Messages (need friends/DM systems — own missions). Sidebar stays a top nav until those exist.
- [ ] Light theme tokens (toggle infra + `darkMode: 'class'` are in place; UI is dark-first).
- [ ] Apply pending migrations to the live database (`prisma migrate deploy`) — no local DB on this machine, migrations are hand-written in Prisma style and untested against a server.

## Completed

- [x] Created progress.md.
- [x] Reviewed project structure; picked next safe improvement (unit tests for pure layers).
- [x] Added Vitest + `npm test` / `test:watch`; 77 tests for `scoring.ts` and `packs.ts` pass; `verify` green; README scripts table and test-gap bullet updated.

## Backlog Ideas

- [ ] Rate-limit `POST /api/auth/register` per IP (account-enumeration via 409s).
- [ ] Revocable sessions (token-version column or DB sessions) — JWTs currently live 30 days unrevokable.

## Blocked

- None.
