/**
 * lib/market.ts
 * ---------------------------------------------------------------------------
 * What a board's address asks for: its order and its price range.
 *
 * Pure module - no I/O. The database does the ordering (`lotPage` in
 * `lib/server/lot-order.ts`).
 */

export const AUCTION_SORTS = [
  'ending',
  'recent',
  'lowest',
  'highest',
  'budget',
  'wished',
  'missing',
  'friends',
  'sets',
] as const;

/**
 * `budget` is the lots the player can bid on with the coins they have, dearest first.
 * `wished` and `missing` are the lots of cards on their wishlist, and of cards they have no
 * copy of, the soonest to end first. `friends` is what the player's friends are
 * selling, `sets` the cards of any collection set they have no copy of.
 */
export type AuctionSort = (typeof AUCTION_SORTS)[number];

export const DEFAULT_AUCTION_SORT: AuctionSort = 'ending';

/**
 * Parse the `sort` query parameter, accepting the legacy value names from
 * before the WikiDex rename (`price_asc`, `price_desc`, `new`) so older
 * clients keep working.
 */
export function parseAuctionSort(value: unknown): AuctionSort {
  if (value === 'recent' || value === 'new') return 'recent';
  if (value === 'lowest' || value === 'price_asc') return 'lowest';
  if (value === 'highest' || value === 'price_desc') return 'highest';
  if (
    value === 'budget' ||
    value === 'wished' ||
    value === 'missing' ||
    value === 'friends' ||
    value === 'sets'
  ) {
    return value;
  }
  return 'ending';
}

/** The largest number the price columns hold. */
const HIGHEST_PRICE = 2_147_483_647;

export interface PriceRange {
  /** Inclusive floor on the effective price, or null for open-ended. */
  minPrice: number | null;
  /** Inclusive ceiling on the effective price, or null for open-ended. */
  maxPrice: number | null;
}

/**
 * Parse `minPrice` / `maxPrice` query parameters into an effective-price
 * range. Non-numeric or negative values are ignored (open-ended) rather
 * than rejected - a malformed filter should widen the board, never 400 a
 * browse. An inverted range (min > max) matches nothing.
 */
export function parsePriceRange(query: { minPrice?: unknown; maxPrice?: unknown }): PriceRange {
  const parse = (value: unknown): number | null => {
    const amount =
      typeof value === 'string' || typeof value === 'number' ? Math.floor(Number(value)) : NaN;
    return Number.isInteger(amount) && amount >= 0 ? Math.min(amount, HIGHEST_PRICE) : null;
  };
  return { minPrice: parse(query.minPrice), maxPrice: parse(query.maxPrice) };
}
