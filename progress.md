# Progress

## Current Goal

Ship the Card Duels / Quiz Combat Engine (PvP + bots) with daily limits, per mission brief. Afterwards: purchase-route integration tests.

## Agent Rules

- Do not ask questions unless truly blocked.
- Make reasonable assumptions and continue.
- Work on unfinished TODOs in order.
- Mark completed TODOs with [x].
- Add new bugs, ideas, and follow-up work as TODOs.
- Run tests, lint, or build when available.
- Do not run destructive commands, force pushes, production deploys, or database resets.

## Active TODO

- [x] Schema: Duel model, User.dailyDuelsCount/lastDuelDate, migration.
- [x] Pure engine in src/lib/duels.ts (combat, quiz gen, rewards, reset math).
- [x] Server helpers (atomic allowance, bot/champion drafts, quiz parsing).
- [x] Routes: match/submit/history/allowance + users/lookup.
- [x] UI: /duels arena (picker, VS, quiz, result, history) + nav entry + api-client.
- [x] Unit tests for duels.ts (27 pass); allowance SQL executed against real Postgres semantics.
- [x] Ran verify + build, committed (ae470f6), pushed to origin main (SHA match).
- [ ] Add route-level integration tests for `POST /api/packs/purchase` (spend guard, refunds, 402 path).

## Completed

- [x] Created progress.md.
- [x] Reviewed project structure; picked next safe improvement (unit tests for pure layers).
- [x] Added Vitest + `npm test` / `test:watch`; 77 tests for `scoring.ts` and `packs.ts` pass; `verify` green; README scripts table and test-gap bullet updated.

## Backlog Ideas

- [ ] Rate-limit `POST /api/auth/register` per IP (account-enumeration via 409s).
- [ ] Revocable sessions (token-version column or DB sessions) — JWTs currently live 30 days unrevokable.

## Blocked

- None.
