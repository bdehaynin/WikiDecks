# Progress

## Current Goal

Upgrade Card Duels to full WikiMasters rules (3v3 decks, rarity-scaled trivia, match scoring) per mission brief. Afterwards: purchase-route integration tests.

## Agent Rules

- Do not ask questions unless truly blocked.
- Make reasonable assumptions and continue.
- Work on unfinished TODOs in order.
- Mark completed TODOs with [x].
- Add new bugs, ideas, and follow-up work as TODOs.
- Run tests, lint, or build when available.
- Do not run destructive commands, force pushes, production deploys, or database resets.

## Active TODO

- [x] Engine in `src/lib/duels.ts` (additive): `validateDeck`, `QUESTIONS_PER_RARITY` 1/2/3/4/5/5, snippet/category/stat quiz specs in `generateRoundQuiz`, `resolveMatch`, `maxRarity` + `matchRewards`. Legacy functions untouched.
- [x] Server helpers: `draftBotDeck` + `draftChampionDeck` (top-3 by power), versioned `{version:2, rounds}` quiz envelope + parser (no schema migration).
- [x] Routes: match requires 3 owned unique cards; submit grades per-round arrays with legacy single-round fallback; history adds per-round breakdown.
- [x] UI: 3-slot deck picker, 3-round versus, round-by-round quiz pager with per-rarity counters, victory screen with round breakdown + rewards.
- [x] Unit tests (45 pass in duels.test.ts, 225 total); verify + build green, pushed to origin main.
- [ ] Add route-level integration tests for `POST /api/packs/purchase` (spend guard, refunds, 402 path).
- [ ] Apply pending migrations to the live database (`prisma migrate deploy`) — no local DB on this machine, migrations are hand-written in Prisma style and untested against a server.

## Collaboration note (2026-10-07, duels mission)

- This worktree again contained uncommitted `package.json`/`package-lock.json` edits (this time only `@prisma/client` `7.10.0` → `^7.10.0`, harmless caret). Installed CLI stayed 7.10.0 and the toolchain is green, so the files were left untouched.
- Earlier backup locations for Lenovo's bigger upgrade WIP: `C:\Users\sunsn\AppData\Local\Temp\opencode\lenovo-backup\` (next 16 / prisma 6 / tailwind 4 set) and `...\lenovo-backup-prisma8\` (prisma 8 RC set).

## Completed

- [x] Created progress.md.
- [x] Reviewed project structure; picked next safe improvement (unit tests for pure layers).
- [x] Added Vitest + `npm test` / `test:watch`; 77 tests for `scoring.ts` and `packs.ts` pass; `verify` green; README scripts table and test-gap bullet updated.

## Backlog Ideas

- [ ] Rate-limit `POST /api/auth/register` per IP (account-enumeration via 409s).
- [ ] Revocable sessions (token-version column or DB sessions) — JWTs currently live 30 days unrevokable.

## Blocked

- None.
