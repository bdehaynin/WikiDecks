# Progress

## Current Goal

Rebrand WikiDex → WikiDecks across user-facing strings (package, metadata, UI, docs) while preserving identifiers, routes and schemas. Afterwards: purchase-route integration tests.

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
- [x] UI/UX refactor: fixed sidebar + drawer + top-right coins (`app-shell.tsx`, header removed), pastel physical `WikiCard` (code pill, star, watermark fallback, compact ATK/DEF), pack hero (CSS booster art, free panel, odds modal, PRO box), `APP_SUBTITLE` + language labels removed.
- [x] Reveal carousel (`booster-reveal.tsx`): closed pack → one focused card per step on a dark stage (`Card i / n`), arrows + neon-green progress dots, progressive CTA (`N remaining cards` → `Collect all`), then the summary grid with best pull and a `View in collection` link. Shared pastel `cardSkin()` keeps the reveal face in sync with `WikiCard`.
- [x] Card spec polish: full-bleed 8/3 artwork (~0.39 of face, measured live), puzzle-piece fallback, category pills on the reveal face, divider + filled red-ATK/blue-DEF footer on both faces, boosted rarity saturation, extract on grid cards.
- [x] Navbox sets: `lib/categories/navbox` (structural filter, `{{Navbox}}` + `{{#invoke:navbox}}` detection, set-name normalisation, batch-view ranking; live `embeddedin` verified, `eifilterredir=nonredirects`), seed prefers navbox with category fallback, endpoints unchanged.
- [x] Grid cards: raw category pills removed (kept on the reveal face per reference, data intact); both faces at ~0.39-0.40 art ratio, puzzle fallback, filled red/blue stats — all measured live in-browser.
- [x] Unit tests (314 pass: navbox, popular, collections); verify + build green, reveal/grid faces measured live in-browser, pushed to origin main.
- [x] Social guilds: schema (`tag`, `emblemConfig`, `monthlyPoints`, `coinsVault`, `accessType`, `maxMembers` 20; `GuildWishlist` 1 want/member; `GuildSeason` ledger; migration `20261009000015_guilds_social`), `POST /api/guilds/create` (2,500-coin fee, LEADER), `GET /api/guilds[/list]` + `GET /api/guilds/[id]` hub (roster, vault, wishlist), `POST /api/guilds/vault/donate`, `POST /api/guilds/wishlist` + `/wishlist/gift` (spare-copy guard, 1 received/day cap, rarity points 5–100), battle points (5/15) wired into duel + room resolution, `/api/cron/guild-monthly-reset` (`CRON_SECRET` bearer; 5000/3000/1000 vault payouts, idempotent per month); tests 648 pass, verify green, pushed to origin main.
- [x] Card photo avatars: schema (`avatarCardId` → `Card`, `avatarFocalX/Y` 0–100 default 50; migration `20261009000016_avatar_card`, `prisma generate`), `GET`+`POST /api/user/avatar` (ownership gate ≥1 copy → 403, unknown → 404, focal 400, `{removeAvatar:true}` clears), `lib/avatar` pure (focal clamp/parse, `object-position`, `toAvatarCardView`, ownership gate) + `lib/server/avatar` persistence, `UserAvatar` global renderer (card photo → legacy URL → initial), picker modal (unique owned grid + `Rechercher une carte...` + `Supprimer la photo`) + crop modal (circular preview, H/V sliders, `← Cartes`/`Enregistrer`), wired into profile header (camera button, self only) + navbar/friends/leaderboard/messages-threads feeds; tests 675 pass (27 new), verify + build green, pushed to origin main.
- [x] Customizable showcase: schema (`showcaseSlots` 5→10, ordered `showcaseCards` copy ids, `showcaseTheme` default `default_slate`, `showcaseThemes`; migration `20261009000017_showcase`), `POST /api/user/showcase/update` (picks + theme, locked themes auto-buy when affordable → 402, over-slot → 400, unowned → 403) + `POST /api/user/showcase/unlock-slot` (flat 1,000 coins, guarded spend, 409 when maxed), `lib/showcase` pure (6-theme asset-ready catalogue, parse, unlock cost, pick-vs-strongest intent) + `lib/server/showcase` resolution/writes, `ProfileShowcaseComponent` (themed frame, empty/locked slots, `+ Unlock Slot` action) + edit modal (slot picker + theme swatches) on self/public profiles; tests 696 pass (21 new), verify + build green, pushed to origin main.
- [x] Multi-tag polish: `lib/tags` strips pasted leading `#` (stored bare, pills keep rendering one `#`, legacy `##` rows display-safe), tag editor shows a live server-consistent `X/10 tags` counter; tests 699 pass, verify green, pushed to origin main.
- [x] Friend profiles + sidebar bell: roster/incoming/outgoing/search avatars and usernames link to `/profile?userId=…` (focal-framed card photos + online dots preserved), public profile already renders showcase/avatar/level/stats; `NotificationBell` gains a `nav` layout (label + live unread badge + panel) pinned in the persistent sidebar (icon bells stay on the top bars for mobile); jsdom tests for profile links and sidebar badge/panel; tests 705 pass, verify + build green, pushed to origin main.
- [x] 200+ catalogue: `src/lib/seed-titles.ts` curates 275 unique articles across history/science/arts/geo/pop-culture (mega-traffic → Legendary/UR via the readership formula, niche → Common/PC; QCMs stay runtime-generated), `prisma/seed.ts` reads the module (+ `SEED_CARDS_ONLY=1` cards-only mode for live DBs with players); `offset` paging added to `/api/catalog` + `/api/collection` (collection cap 200→500 for deep binders/pickers) with Show-more appending in both views; tests 737 pass (seed contract, offset routes, catalogue paging), verify + build green. Live `prisma db seed` NOT run (production write — needs explicit go-ahead).
- [x] Settings trio: theme selector reordered Light-first + Dark-second with System removed (`parseThemePreference` migrates legacy `system` → `dark`; `html:not(.dark)` light chrome layer, cards keep dark styling); blur toggle fixed (hook now stateful — the switch was frozen at its mount value) + account-backed `GET`/`POST /api/user/settings` (`blurArtwork` column, migration `20261009000018_user_settings`, device mirror as fallback, rollback on failed save) + per-card `Click to reveal` peek in `WikiCard` (existing `blur-md` = 12px); `POST /api/user/profile/update` renames OAuth/credentials users (trimmed 3–20 `[a-zA-Z0-9_-]`, case-insensitive uniqueness → 409, session refreshes via `jwt update` trigger re-reading the row) with a settings editor; tests 725 pass (20 new: username validation, settings routes, blur hook, theme selector), verify + build green, pushed to origin main.
- [x] Favorite lock: starring a copy locks it out of listings, proposals, acceptance, gifts and dusting (`lib/favorites.ts` message/code shared by all five routes → 400 `FAVORITE_LOCKED`; accept re-checks at swap time so a later star still blocks); `CardDetailsModal` pins the dark-yellow French lock banner at the foot while starred and disables Sell/Recycle behind `Retirez-la des favoris d'abord` tooltips; tests 755 pass (18 new: lock contract, 400s on all five endpoints, toggle persistence, banner), verify + build green, pushed to origin main.
- [x] Public collection tab + sensitive blur: `/profile?userId=` gains Showcase/Full Collection tabs (`ProfileCollectionTab`: search + friend-tag filter + paging over extended `GET /api/users/inventory` with `totalCount`/`userTags`); `Card.isSensitive` (migration `20261009000019_card_sensitivity`, `lib/sensitivity.ts` adult/graphic heuristic recomputed per re-seed) gates `WikiCard` blur — switch on AND flagged, never otherwise — with the reveal peek kept; `isSensitive` plumbed through collection/catalog/trade/showcase payloads; tests 768 pass (13 new), verify + build green, pushed to origin main.
- [x] On-demand card minting + live search: `getOrCreateWikiCard` (`lib/server/wiki-card-resolver.ts`, cache hit → row, miss → seed pipeline + upsert + quiz warm, opensearch recovery, typed bad/not-found/ineligible) behind signed-in `POST /api/cards/discover` (201 mint / 200 repeat / 404 / 422); catalog search surfaces live `action=opensearch` suggestions under 5 local hits with `Découvrir cette carte Wikipédia` mint buttons (failure-safe, deduped); collection/crafting pickers and pack opening deliberately untouched (owned-copies contexts / stored-rows economy); tests 787 pass (19 new), verify + build green, pushed to origin main.
- [x] Pack-time top-ups: rolled tiers with zero local stock mint from `list=random` candidates through the card pipeline (`lib/server/pack-resolver.ts`: bounded 3 slots × 5 titles, natural-rarity matches only — never force-assigned; misses walk down as before), wired into the purchase draw (pre-transaction) and all pack-opener openings; minted rows are ordinary upserts named by the purchase record; tests 796 pass (9 new), verify + build green, pushed to origin main.
- [x] Pack stage redesign: `/pack` collapses the stacked sections into a header (title + odds modal), a `PackCarousel` (arrows cycle with wrap-around across free → paid → themed → spotlight → PRO, chips jump, position readout) and one central glowing stage hosting the existing open panels (logic untouched, keyed per item); rarity thresholds already matched spec exactly (50/250/1k/5k/20k), regen already 10-cap/10-min, ascending sort and mint fallback already tested; 5 new carousel tests; suite 801 pass, verify + build green, pushed to origin main.
- [ ] Add route-level integration tests for `POST /api/packs/purchase` (spend guard, refunds, 402 path).
- [ ] Consider Turnstile on `/api/packs/free` + `/api/packs/pro-daily` (same farming abuse surface, follow-up).
- [ ] Apply pending migrations to the live database (`prisma migrate deploy`) — no local DB on this machine, migrations are hand-written in Prisma style and untested against a server.

## Completed

- [x] Created progress.md.
- [x] Reviewed project structure; picked next safe improvement (unit tests for pure layers).
- [x] Added Vitest + `npm test` / `test:watch`; 77 tests for `scoring.ts` and `packs.ts` pass; `verify` green; README scripts table and test-gap bullet updated.

## Backlog Ideas

- [ ] Revocable sessions (token-version column or DB sessions) — JWTs currently live 30 days unrevokable.

## Blocked

- None.
