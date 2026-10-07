# Progress

## Current Goal

Ship the Guild System & Leaderboards (teams, members-only chat, achievements, ranked boards) per mission brief. Afterwards: purchase-route integration tests.

## Agent Rules

- Do not ask questions unless truly blocked.
- Make reasonable assumptions and continue.
- Work on unfinished TODOs in order.
- Mark completed TODOs with [x].
- Add new bugs, ideas, and follow-up work as TODOs.
- Run tests, lint, or build when available.
- Do not run destructive commands, force pushes, production deploys, or database resets.

## Active TODO

- [x] Schema: `Guild.iconUrl` + `messages`, `GuildMessage`, `Achievement` + `UserAchievement` models, migration `20261007000002_guilds_chat_achievements`, `prisma generate`.
- [x] Pure engine in `src/lib/guilds.ts` (input parsing, succession, collection/duel scoring, ranking) + catalogue in `src/lib/achievements.ts`.
- [x] Server helpers in `src/lib/server/guilds.ts` (atomic create/join/leave with leader handover, members-only chat, idempotent awards, ranked directory + leaderboard).
- [x] Routes: `GET` guilds, `create`/`join`/`leave`/`mine`, `GET`+`POST` messages, `GET /api/leaderboard` (public), `GET /api/achievements`.
- [x] UI: `/guilds` hub (browse/search, found modal, dashboard with roster/chat/achievements) + `/leaderboard` (players + guilds) + nav entries + api-client.
- [x] Unit tests for `guilds.ts` (21 pass); verify + build green, pushed to origin main.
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
