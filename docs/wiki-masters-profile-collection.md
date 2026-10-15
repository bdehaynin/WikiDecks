# WikiMasters profile & collection — reference documentation

Reverse-engineered from `https://www.wiki-masters.com/profile` and
`https://www.wiki-masters.com/collection` on 14 October 2026
(deployment `dpl_5zgsghNovuPWzFyqKbherQkQCbwB`), authenticated read-only session
(account: Wiki-Yugi, 4 096 cards). **Nothing was mutated** (no favorite, tag,
discard, sale, or showcase change). Sources: observed UI text, official
`GET` responses, and static analysis of chunks `0qktbe9cahavo.js` (collection,
35 KB), `0pp4ar6vgq--l.js` (card modal, 48 KB), `0266udf26fy_y.js` + `015o2n7xkowr2.js`
(profile/showcase). Labels: **observed / inferred / unknown**.

## 1. Profile (`/profile`) — disposition

Header: avatar (initials fallback, blur-aware), username, `4 096 cartes ·
Depuis sept. 2026` (`joinedAt` fr-FR short-month), online state
(`En ligne récemment` if last seen < 5 min), tag chips, visibility switch.
Sections: **Histoire** (top categories with counts: `Internet & memes ×39`…),
**Vitrine** (showcase galleries, §3), **Ma Collection** (link to full grid),
**Mes Amis** (friend roster shortcut). Privacy toggle: `Visible de tous /
Amis seulement` + mobile `Profil public` switch (`Rendre privé / public`).

- **Avatar editing** (chunk-observed): `PATCH /api/profile/<id>
  {avatar_pos_x, avatar_pos_y, avatar_user_card_id?}` (reposition + pick an
  owned card as avatar image) or `{clear_avatar: true}`. Position defaults 50/50.
- **Profile APIs** (observed): `GET /api/my-collection/stats`,
  `GET /api/showcase`, `GET /api/my-collection`, `PUT /api/showcase/gallery
  {gallery_index, name}`, `PATCH /api/profile/<id>`.

## 2. Collection stats (observed)

`GET /api/my-collection/stats` → `{total: 4096, totalUnique: 4093,
rarityCounts: {C: 2735, PC: 865, R: 327, SR: 145, UR: 22, L: 2},
tagOptions: [{id, user_id, name, color, created_at, cardCount}]}` — 10 user tags
observed (`Histoire 42`, `Internet & memes 39`, `Grece antique 17`, … each with
a hex color). 3 duplicate copies account for total − unique.

## 3. Vitrine — showcase galleries (observed)

- Model: up to **10 named galleries × 4 slots = 40 positions**
  (`MAX_GALLERIES 10`, `SLOTS_PER_GALLERY 4`, `MAX_POSITION 39`,
  `MAX_GALLERY_NAME_LENGTH 40`, default name `Vitrine N+1`).
- **Unlock rule** (exact, chunk-observed):
  `galleryCountForCards = cards ≤ 0 ? 1 : min(10, max(1, ceil(cards / 5000)))` —
  one gallery per 5 000 cards; this account (4 096) has exactly 1.
- Slot mechanics: `Choisir une carte` picker modal fills a slot, `Retirer de la
  vitrine` (× button) empties it; galleries renamable
  (`PUT /api/showcase/gallery`). Empty state: `Aucune carte en vitrine.`
- **Snapshots:** each pinned slot freezes `snapshot_atk/def/rarity` plus
  `is_shiny` at pin time — observed drift proves it (`L'École d'Athènes`:
  snapshot 6985/SR vs live 8382/UR). Showcase displays history, not live stats.

## 4. Collection grid (`/collection`) — disposition and query

- Header: `🃏 Collection`, `Sélectionner` (bulk mode), `Toutes les étiquettes`
  (tag filter incl. untagged), rarity pills **L/UR/SR/R/PC/C**, sort dropdown
  (**Rareté / Nom / Favoris / Date d'ajout**), search field, pagination
  `← Précédent · Page 1 / 82 · Suivant →` (~50 cards/page, inferred from
  4096 ÷ 82). Tiles show rarity badge, title, snippet, category chips,
  `+N` extra-copy count, ATK/DEF.
- List API (observed): `GET /api/my-collection?page=&q=&rarities=&tagId=…
  &untagged=&sort=&stats=0|1` (stats inlined on page 1 only); 401 → `Session
  expirée — reconnecte-toi pour vo[ir]…`.

## 5. Bulk selection mode (observed)

`Sélectionner` arms checkboxes; `Tout sélectionner (page)` /
`Désélectionner la page`; per-action counts (`Mettre en favori (N)`).
Actions (all chunk-observed):

- **Favorite:** direct `user_cards.update({starred})` for the id set —
  `N carte(s) mise(s) en favori (verrouillée(s)).` / un-favorite mirrors.
  Favorites are a **lock**: `Carte en favori : verrouillée. Retirez-la des
  favoris pour la vendre, la défausser ou l'échanger.` (amber banner in the
  card modal; same lock family as battles/auctions/trades).
- **Discard:** `POST /api/user-cards/bulk-discard {card_ids[]}` (single:
  `POST /api/user-cards/<id>/discard`). Single-discard modal: `Défausser cette
  carte ? — Vous en avez N. Un exemplaire sera retiré définitivement…` with a
  **+1 WB** chip on the button (destroy one copy → +1 Wikibidou, then
  `broadcastWikibidousBalanceRefresh`). Failures: `Impossible de défausser`,
  `Erreur réseau`.
- **Tags:** apply = `user_card_tags.upsert({onConflict:
  "user_card_id,tag_id"})`, remove in batches of 100
  (`delete…in(user_card_id, slice(a, a+100))`), with added/skipped tallies.
  Tag CRUD: create (`Nouvelle étiquette…`, ≤48 chars, random default color,
  `Une étiquette avec ce nom existe déjà.` on 23505 conflict, `Étiquette
  créée.`), rename (same uniqueness rule, `Étiquette renommée.`), recolor
  (hex `#rrggbb` validated, `Couleur invalide…`, `Couleur mise à jour.`),
  delete with `window.confirm` quoting affected card count
  (`Supprimer « X » ? Elle sera retirée de N cartes…`).
- **Trade entry:** a bulk action opening the trade flow (`/api/trades` literal
  in the collection chunk; full flow lives in the trades system, not detailed
  here).

## 6. Card detail modal (observed)

Props: card, `starred`, copy `count`, `userCardId`, tags catalog, friend-offer
states. Tabs **Détails / Marché**; star toggle; tag editor; friend trade picker
(`N amis possèdent cette carte — choisis avec qui échanger :`, friend dropdown,
`Copier la liste des amis`); Wikipedia link; blurred art fallback
(`center 28%` anchor, 1.15× + 12px blur when sensitive-hidden).

- **Market tab:** `GET /api/marketplace/mine` → `{sellingCount,
  maxConcurrentAuctions}` (cap constant `MAX_CONCURRENT_AUCTIONS_REGULAR`);
  the actual list-for-sale form lives in the marketplace chunk (not loaded
  here — sale mechanics out of scope for this doc).
- **Locks:** favorite lock (above) and escrow lock (`Carte verrouillée par X`
  — auction/battle/trade holder, holder identified).
- **Discard:** as §5 (`Défausser` + `+1` WB chip, confirm, balance refresh).

## 7. Interactions between systems

- **Collection → battles:** deck picker draws on owned copies; fielded copies
  lock against sale/trade/discard/guild-gift (shared lock protocol).
- **Collection → market:** sale competes with the concurrent-auction cap;
  `broadcastWikibidousBalanceRefresh` keeps the header balance live after
  discards/sales.
- **Collection → guilds:** wishlist donations consume spare copies
  (`owned_copy_ids[0]`); `starred`/locked copies can't be given.
- **Collection → profile:** stats feed the header counts and `Histoire`
  categories; showcase pins snapshot copies; avatar can be any owned card.
- **Collection → trades:** bulk and per-card entry points with friend picker
  pre-filtered to owners of that card.

## 8. Follow-up findings: former unknowns (14 Oct 2026, read-only)

### 8.1 Exact page size: 50 (observed)

The list request carries no page-size parameter
(`GET /api/my-collection?sort=rarity&page=0&stats=0`) and returns exactly
**50 cards** (`collection.length: 50`) — server default. 4 096 cards ÷ 50 =
81.9 → 82 pages, matching the pager. Response envelope:
`{collection[], total, rarityCounts, tagOptions, pendingTradeCardIds[]}` —
the last field drives the `Échange en attente` tile label.

### 8.2 Sell form (observed, opened read-only, never confirmed)

The card modal's `Mettre aux enchères` button opens the listing form:
`Un exemplaire sera mis en réserve pour la durée de l'enchère.` (escrow) +
live cap `Enchères actives : N/5` (regular 5, PRO 10 via
`maxConcurrentAuctions`), card recap + `MARCHÉ · <RARITY>`, **`MOYENNE 98`**
— the card's average sale price in WB (from PRO-gated
`GET /api/marketplace/cards/<id>/sales`; non-PRO gets `pro_required`),
`MISE DE DÉPART` number input (**default 10, min 1**, no max), `DURÉE`
chips **10 min / 30 min / 1 h / 3 h / 6 h / 12 h**, `Annuler` /
`Lancer l'enchère`. Auction display states include `settled_sold`,
price label `Mise actuelle` (with bids) vs `Mise de départ` (without),
`base_amount / current_bid / current_bidder_id / end_at` fields. Creation
endpoint and fee structure were not submitted and remain **unknown**
(the form POST was deliberately never sent).

### 8.3 Bulk-trade result: no such action (observed absence)

The bulk bar contains exactly: `Tout sélectionner (page)` /
`Désélectionner la page`, `Étiqueter`, `Retirer l'étiquette`,
`Mettre en favori (N)`, and the discard button (titled `Les cartes en favori
sont verrouillées : ni défausse, ni vente, ni échange`). The earlier-noted
`/api/trades` literal only feeds `GET /api/trades?active=1` →
`pendingTradeCardIds` (tile labels + skip logic). **Trading is per-card modal
only** (friend picker pre-filtered to owners); there is no bulk-trade result
because there is no bulk trade. Related precision: bulk discard **skips**
(rather than fails) ineligible copies —
`N carte(s) de la sélection est/sont en favori ou en échange en attente :
elle(s) ne sera/seront pas défaussée(s).` Select-mode tiles of starred cards
are `locked` (unselectable); the star toggle itself reads `Ajouter aux favoris
(verrouille la carte : ni défausse, ni vente, ni échange)` /
`Retirer des favoris (déverrouille la carte)`.

### 8.4 Gift-vs-starred: server-gated, almost certainly rejected (inferred)

The guild client contains **zero** starred/lock strings: eligibility arrives
as server-computed `can_donate` + `owned_copy_ids[]` (green ring), and the
donate dialog (`Offrir cette carte — Une copie de <Titre> sera transférée à
<username>.`) surfaces raw server errors (`Impossible d'offrir la carte`
fallback). No positive case was inspectable (all visible entries:
`owned_copy_ids: []`). **Inference:** a starred copy is almost certainly
excluded server-side — the lock protocol is global (`ni défausse, ni vente,
ni échange`, plus battle/auction escrow) and gifting is a stricter transfer
than any of those — but confirming would require donating a starred copy, i.e.
giving away a real card, so it stays **unconfirmed by design**.
