# Progress

## Current Goal

Ship artwork fallbacks + Stripe monetization (credits + WikiMasters PRO) with enforced perks, per mission brief. Afterwards: purchase-route integration tests.

## Agent Rules

- Do not ask questions unless truly blocked.
- Make reasonable assumptions and continue.
- Work on unfinished TODOs in order.
- Mark completed TODOs with [x].
- Add new bugs, ideas, and follow-up work as TODOs.
- Run tests, lint, or build when available.
- Do not run destructive commands, force pushes, production deploys, or database resets.

## Active TODO

- [x] Schema: Card.customImageUrl/isCustomArtwork, User Stripe+PRO fields, CoinPurchase, migration.
- [x] Artwork overrides map (6 verified Commons URLs) + precedence in wikipedia.ts/seed/routes.
- [x] Stripe client + checkout/portal/webhook routes.
- [x] PRO perks module + free/pro-daily claim routes + auction caps + market gating.
- [x] UI: /pro page, header PRO badge, pack claim buttons, api-client additions.
- [x] Unit tests for pro/products/artwork modules.
- [ ] Run verify + build, commit, push to origin main.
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
