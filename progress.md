# Progress

## Current Goal

Ship the Auction House & Marketplace (trading & bidding system) with escrowed bids, settlement and PRO-gated analytics, per mission brief. Afterwards: purchase-route integration tests.

## Agent Rules

- Do not ask questions unless truly blocked.
- Make reasonable assumptions and continue.
- Work on unfinished TODOs in order.
- Mark completed TODOs with [x].
- Add new bugs, ideas, and follow-up work as TODOs.
- Run tests, lint, or build when available.
- Do not run destructive commands, force pushes, production deploys, or database resets.

## Active TODO

- [x] Schema: `Bid` + `MarketSale` models, `Auction.startingBid` (renamed from `minBid`) + `highestBidderId`, `COMPLETED` status, migration `20261007000001_auction_house`, `prisma generate`.
- [x] Pure engine in `src/lib/auctions.ts` (min bids, validation, escrow math, settlement outcomes, listing parsing).
- [x] Server helpers in `src/lib/server/auctions.ts` (tier-capped create, atomic bid/escrow/refund, settle with ownership transfer + seller payout + `MarketSale`, unbid-only cancel).
- [x] Routes: `GET` board + `POST` list, `create` alias, `bid`, `settle`, `cancel`, `GET /api/market/history` (PRO); stats detail counts `SOLD` + `COMPLETED`; collection exposes `userCardId`.
- [x] UI: `/marketplace` (board, countdowns, bid modal with PRO price history, create-listing modal, analytics + FREE teaser) + nav entry + api-client.
- [x] Unit tests for `auctions.ts` (28 pass, 162 total); verify + build green, pushed to origin main.
- [ ] Add route-level integration tests for `POST /api/packs/purchase` (spend guard, refunds, 402 path).
- [ ] Apply pending migrations to the live database (`prisma migrate deploy`) — no local DB on this machine, migration is hand-written in Prisma style and untested against a server.

## Completed

- [x] Created progress.md.
- [x] Reviewed project structure; picked next safe improvement (unit tests for pure layers).
- [x] Added Vitest + `npm test` / `test:watch`; 77 tests for `scoring.ts` and `packs.ts` pass; `verify` green; README scripts table and test-gap bullet updated.

## Backlog Ideas

- [ ] Rate-limit `POST /api/auth/register` per IP (account-enumeration via 409s).
- [ ] Revocable sessions (token-version column or DB sessions) — JWTs currently live 30 days unrevokable.

## Blocked

- None.
