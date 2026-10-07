# Progress

## Current Goal

Ship the Peer-to-Peer Direct Card Trading System (proposals, atomic swaps, trade hub) per mission brief. Afterwards: purchase-route integration tests.

## Agent Rules

- Do not ask questions unless truly blocked.
- Make reasonable assumptions and continue.
- Work on unfinished TODOs in order.
- Mark completed TODOs with [x].
- Add new bugs, ideas, and follow-up work as TODOs.
- Run tests, lint, or build when available.
- Do not run destructive commands, force pushes, production deploys, or database resets.

## Active TODO

- [x] Schema: `Trade.status` string, `TradeCard` pins `UserCard` + `side`, `offeredCards` relation, dropped `TradeStatus` enum, migration `20261007000003_direct_trades`, `prisma generate`.
- [x] Pure engine in `src/lib/trades.ts` (proposal parsing, accept validation, swap planning, conflict detection).
- [x] Server helpers in `src/lib/server/trades.ts` (ownership/duplicate/auction checks on propose; atomic accept with rival-trade + auction invalidation; buckets; public inventory).
- [x] Routes: `POST /api/trades/create`, `GET /api/trades`, `POST /api/trades/respond`, `GET /api/users/inventory`.
- [x] UI: `/trades` hub (Received/Sent/History, give-vs-receive, accept/reject/cancel, username lookup) + reusable proposal modal + guild-roster trade button + nav entry + api-client.
- [x] Unit tests for `trades.ts` (17 pass); verify + build green, pushed to origin main.
- [ ] Add route-level integration tests for `POST /api/packs/purchase` (spend guard, refunds, 402 path).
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
