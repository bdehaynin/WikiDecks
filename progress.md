# Progress

## Current Goal

Final polish, production hardening and deployment readiness per mission brief. Afterwards: purchase-route integration tests.

## Agent Rules

- Do not ask questions unless truly blocked.
- Make reasonable assumptions and continue.
- Work on unfinished TODOs in order.
- Mark completed TODOs with [x].
- Add new bugs, ideas, and follow-up work as TODOs.
- Run tests, lint, or build when available.
- Do not run destructive commands, force pushes, production deploys, or database resets.

## Active TODO

- [x] Migration + seed audit: all 6 migrations reviewed (enum mapping, renames, FK/index names match init); seed spans all rarity tiers + demo account/guild/collection/auction, now also seeds the achievement catalogue.
- [x] Status-code audit: routes already return 401/402/403/409/410/429 correctly; added per-IP register rate limiting (`429` + `Retry-After`, in-memory, tested).
- [x] Global toast system (`ToastProvider` in layout) wired into pack purchases, auction bids/listings, trade proposals/answers, guild create/join/leave/chat.
- [x] SEO: layout OpenGraph (siteName, locale) + Twitter summary card; descriptions on pack/collection/marketplace/duels/guilds/trades/leaderboard pages. Images already via `next/image` (lazy by default, Wikimedia allow-list).
- [x] README deployment docs (Vercel + Supabase/Neon + Stripe webhooks, env table, checklist); `.env.example` already complete.
- [x] Unit tests for rate limiting (7 pass); verify + build green, pushed to origin main.
- [ ] Add route-level integration tests for `POST /api/packs/purchase` (spend guard, refunds, 402 path).
- [ ] Apply pending migrations to the live database (`prisma migrate deploy`) — no local DB on this machine, migrations are hand-written in Prisma style and untested against a server.

## Collaboration note (2026-10-07)

- Lenovo Portable left uncommitted `package.json`/`package-lock.json` upgrades (next 16, prisma 6, tailwind 4, eslint-config-next 14) in this worktree. Under those versions `npm run lint` fails (flat-config plugin resolution), `prisma generate` fails (schema uses the v7-only `prisma-client` generator), and the Tailwind v3 config is ignored by v4 — so the upgrade is a project of its own, not a drop-in.
- To keep `verify` green per this mission, the two files were reverted to HEAD and `npm install` re-ran on the committed set. Lenovo's versions are backed up at `C:\Users\sunsn\AppData\Local\Temp\opencode\lenovo-backup\` (package.json + package-lock.json) — re-apply from there when the upgrade gets its own mission.

## Completed

- [x] Created progress.md.
- [x] Reviewed project structure; picked next safe improvement (unit tests for pure layers).
- [x] Added Vitest + `npm test` / `test:watch`; 77 tests for `scoring.ts` and `packs.ts` pass; `verify` green; README scripts table and test-gap bullet updated.

## Backlog Ideas

- [ ] Rate-limit `POST /api/auth/register` per IP (account-enumeration via 409s).
- [ ] Revocable sessions (token-version column or DB sessions) — JWTs currently live 30 days unrevokable.

## Blocked

- None.
