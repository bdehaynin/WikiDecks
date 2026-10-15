/**
 * lib/favorites.ts
 * ---------------------------------------------------------------------------
 * Favorite protection: starring a copy locks it out of every outbound move.
 *
 * A favorited copy cannot be listed, traded, gifted or dusted - the star is
 * a lock, not a label. Enforcement lives in the server transactions
 * (auctions, trades, gifts, dusting); this module holds the single message
 * and the predicate so routes and components can never disagree about
 * either. Favoriting itself (`POST /api/collection/favorite`) is always
 * allowed - the lock only blocks *losing* the copy.
 *
 * No I/O, no database - everything here is unit-testable in isolation.
 */

/** Served with every 400 that a favorite lock causes. */
export const FAVORITE_LOCK_MESSAGE =
  'Favorited cards are locked and cannot be traded, sold, or discarded.';

/** Machine code accompanying the message (lets clients branch without prose). */
export const FAVORITE_LOCK_CODE = 'FAVORITE_LOCKED';

/** True when the copy carries the favorite lock. */
export function isFavorited(copy: { isFavorite: boolean } | null | undefined): boolean {
  return copy?.isFavorite === true;
}
