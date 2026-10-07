# Progress

## Current Goal

Ship the free-booster refill system, official drop rates, and the missing community pages (friends, messages, catalog, profile) per mission brief. Afterwards: purchase-route integration tests.

## Agent Rules

- Do not ask questions unless truly blocked.
- Make reasonable assumptions and continue.
- Work on unfinished TODOs in order.
- Mark completed TODOs with [x].
- Add new bugs, ideas, and follow-up work as TODOs.
- Run tests, lint, or build when available.
- Do not run destructive commands, force pushes, production deploys, or database resets.

## Active TODO

- [x] Stockpile: `freeBoosters` + `lastBoosterRefillAt` + `lastSeenAt` + `Friendship` + `DirectMessage` models, migration `20261007000005_boosters_friends_messages`, `prisma generate`.
- [x] Pure engines: `lib/boosters` (10-min accrual, cap 10, parked clock), official drop weights + 5-card guarantee in `packs`, `lib/social` (relationships, threads, validation), `lib/levels` (quadratic Dex levels from leaderboard score).
- [x] Routes: `POST /api/packs/open-free` (OCC spend + turnstile + 5-card mint), `GET /api/packs/boosters`, friends request/respond/remove/list, messages + threads (friends-only, read receipts), presence heartbeat, profile (self + public), catalog (public).
- [x] UI: `/pack` booster panel (countdown, turnstile, reveal), `/friends` (requests, online dots, duel/message links), `/messages` (threads + polling conversation), `/catalog` (ladder counts + filters), `/profile` (level, stats, showcase, completion), presence beacon, nav entries, `/duels?rival=` invites.
- [x] Unit tests (refill, cap, drop boundaries + distribution, guarantee, social, levels); verify + build green, pushed to origin main.
- [ ] Add route-level integration tests for `POST /api/packs/purchase` (spend guard, refunds, 402 path).
- [ ] Consider Turnstile on `/api/packs/free` + `/api/packs/pro-daily` (same farming abuse surface, follow-up).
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
