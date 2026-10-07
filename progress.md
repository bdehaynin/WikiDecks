# Progress

## Current Goal

Enforce mandatory Cloudflare Turnstile bot protection on pack purchases and registration per mission brief. Afterwards: purchase-route integration tests.

## Agent Rules

- Do not ask questions unless truly blocked.
- Make reasonable assumptions and continue.
- Work on unfinished TODOs in order.
- Mark completed TODOs with [x].
- Add new bugs, ideas, and follow-up work as TODOs.
- Run tests, lint, or build when available.
- Do not run destructive commands, force pushes, production deploys, or database resets.

## Active TODO

- [x] `src/lib/turnstile.ts`: injectable `verifyTurnstileToken` (missing → no call, failed/error fail closed, dev bypass with warning when secret unset) + 6 unit tests.
- [x] Backend: purchase requires token (400 missing / 403 rejected, verified before DB work); register requires token after rate-limit, before validation.
- [x] Frontend: shared `TurnstileWidget` (dark theme, reset signal, renders nothing without a site key), pack panel gates + resets per attempt, register form gates + resets on failure.
- [x] Env template + README (endpoint docs, env table); `verify` + build green, pushed to origin main.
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
