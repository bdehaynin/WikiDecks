# WikiDecks profile and collection

Implemented from [the WikiMasters profile and collection reference](wiki-masters-profile-collection.md).

## Profiles and showcases

- Profiles show join month, recent activity within five minutes, copy/unique/duplicate totals, and tag counts as a collection story. Owners have collection and friends shortcuts.
- The visibility switch persists `User.profilePublic`. Owners and accepted friends may view friends-only profiles. The public profile, inventory, and wishlist APIs all enforce the same access check before assembling their responses.
- Avatar selection uses the paginated inventory picker, so cards beyond the first 500 are available. Existing owned-card validation, cropping, focal positions, removal, and artwork preferences continue to apply.
- Showcases use named galleries of four positions. Capacity is `min(10, max(1, ceil(cards / 5000)))` galleries, including one gallery for an empty collection. The second gallery unlocks at 5,001 copies. Names allow 40 characters. Owners can fill, replace, remove, and rename positions/galleries.
- Pinning saves ATK, DEF, rarity, shiny and full-art state. Rendering uses the saved values while checking current copy ownership. Moving an existing pin retains its snapshot; removing and later pinning it again records a new one. Sold, gifted, traded, or discarded copies leave an empty position.
- Gallery capacity is earned automatically without a coin charge. The old slot-unlock endpoint refreshes earned capacity for compatibility. Existing appearance themes remain available; purchases and showcase updates now commit atomically, and concurrent saves cannot buy a theme twice.
- Profile XP and statistics are aggregated in PostgreSQL. Only pinned card faces are loaded for showcase rendering, rather than the complete collection.

## Collection

- The grid uses 50-copy pages with Previous/Next controls, rarity filters, search, untagged/tag filters, and rarity/name/favorites/date ordering. Favorites sort first. Existing `favoritesOnly` API callers still receive a filtered result.
- Statistics count all copies, distinct articles, extra copies, copies by rarity, and copies per tag. Duplicate badges use the full owned article count even when duplicates span pages; printing variants continue to have separate visual stacks.
- Tag management supports creation, rename, color changes, and deletion. Names allow 48 characters, uniqueness checks ignore case, and colors require six-digit hex values. Deletion confirms the affected copy count. Empty registered tags remain available in the manager and filter.
- Bulk favorites, tag changes, and discard use a single authenticated request. Add/remove operations preserve unrelated tags and report skipped unchanged/full tag sets. Page selection can be toggled together.
- Bulk discard locks the selected copy rows, skips favorites and copies committed to auctions, pending trades, ready/active rooms, tactical duels, reference battles, or reference parties, and credits each actually deleted copy by its rarity (1 WikiCoin for a Common or Uncommon, 3 Rare, 8 Super Rare, 25 Ultra Rare, 100 Legendary) in the same transaction. Repeated or simultaneous requests cannot credit the same copy twice. Unowned/missing copies are skipped.
- Tiles and the inspector show copy lock reasons. The single-discard confirmation states the owned count and permanent removal. The existing shared favorite/escrow checks remain the authority for outbound actions.
- The inspector can find accepted friends who own an available copy, copy their names, and open the existing trade proposal flow with the chosen friend. Trading remains a per-card action.
- Listing starts at 10 WikiCoins and offers 10 minutes, 30 minutes, 1 hour, 3 hours, 6 hours, and 12 hours. The parser preserves the two fractional-hour durations. Existing pricing, escrow, listing caps, and PRO market-history rules remain supported.

## APIs and migration

Existing profile, inventory, showcase, collection, favorite, tag, discard, and marketplace routes remain in use. Additions:

| Route                            | Purpose                                                      |
| -------------------------------- | ------------------------------------------------------------ |
| `PATCH /api/profile/visibility`  | Set `{ public: boolean }` for the current account            |
| `PUT /api/user/showcase/gallery` | Rename an unlocked `{ index, name }`                         |
| `GET /api/collection/stats`      | Collection totals, rarity counts and tag catalogue           |
| `POST /api/collection/manage`    | Bulk copy actions or tag CRUD, scoped to the current account |
| `GET /api/cards/friends?cardId=` | Accepted friends with an available copy                      |

`GET /api/collection` adds `untagged=1`, `sort=favorites`, and opt-in `stats=1`. Responses include per-copy lock labels and global owned-copy counts. The collection UI requests statistics on page one and retains them while paging.

Deploy `20261014170000_profile_collection` before the new application. It adds profile visibility, gallery names, showcase snapshots, and tag display labels. Existing profiles default to public. Existing pins are snapshotted from their current card values at migration time; historical values from before migration cannot be reconstructed. Legacy pins beyond currently earned capacity are preserved and become visible as galleries unlock.

The migration and real transactions were verified on an expiring isolated Neon branch, including 5,001-card capacity, frozen stats after card restats, private-profile access, tag CRUD, locked-copy skips, concurrent theme purchases, and concurrent discard replay protection. Production data was not migrated during implementation.
