# Progress

## Current Goal

Ship the social Guild feature, team leaderboards and chat system on branch `feature/guilds-and-leaderboards`, per mission brief. Afterwards: purchase-route integration tests.

## Agent Rules

- Do not ask questions unless truly blocked.
- Make reasonable assumptions and continue.
- Work on unfinished TODOs in order.
- Mark completed TODOs with [x].
- Add new bugs, ideas, and follow-up work as TODOs.
- Run tests, lint, or build when available.
- Do not run destructive commands, force pushes, production deploys, or database resets.

## Active TODO

- [x] Schema: Guild.iconUrl, GuildMessage model, User.messagesSent back-ref, migration.
- [x] Pure engine in src/lib/guilds.ts (roles, scoring, message rules).
- [x] Routes: list/create/join/leave/role/detail/messages + public leaderboard.
- [x] UI: /guilds hub (directory, create modal, dashboard, roster, chat) + /leaderboard + nav + api-client.
- [x] Unit tests for guilds.ts (15 pass, 177 total).
- [x] Ran verify + build, committed (30ba1c3), pushed feature/guilds-and-leaderboards (SHA match).
- [ ] Add route-level integration tests for `POST /api/packs/purchase` (spend guard, refunds, 402 path).

## Completed

- [x] Created progress.md.
- [x] Reviewed project structure; picked next safe improvement (unit tests for pure layers).
- [x] Added Vitest + `npm test` / `test:watch`; 77 tests for `scoring.ts` and `packs.ts` pass; `verify` green; README scripts table and test-gap bullet updated.
- [x] Auction House & Marketplace mission (other machine): `Bid` + `MarketSale` models, escrowed bidding, settlement, PRO analytics, pushed to `main`.

## Backlog Ideas

- [ ] Rate-limit `POST /api/auth/register` per IP (account-enumeration via 409s).
- [ ] Revocable sessions (token-version column or DB sessions) — JWTs currently live 30 days unrevokable.

## Blocked

- None.
