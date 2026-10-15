/**
 * lib/market.ts
 * ---------------------------------------------------------------------------
 * Marketplace pricing and sorting.
 *
 * Pure module - no I/O. The board route fetches active listings and sorts
 * them here, so the ordering rules are unit-testable and the client preview
 * can sort identically. The "price" of a listing is its standing bid, or
 * the seller's reserve while nobody has bid - sorting on `currentBid` alone
 * would rank every unbid listing as free.
 */

export const AUCTION_SORTS = ['ending', 'recent', 'lowest', 'highest'] as const;

export type AuctionSort = (typeof AUCTION_SORTS)[number];

export const DEFAULT_AUCTION_SORT: AuctionSort = 'ending';

/** Minimal listing shape needed to price and order a board. */
export interface SortableAuction {
  startingBid: number;
  currentBid: number;
  expiresAt: Date | string;
  createdAt: Date | string;
}

/** Standing bid, falling back to the reserve while nobody has bid. */
export function auctionEffectivePrice(
  auction: Pick<SortableAuction, 'startingBid' | 'currentBid'>,
): number {
  return auction.currentBid > 0 ? auction.currentBid : auction.startingBid;
}

function timestamp(value: Date | string): number {
  const stamp = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(stamp) ? 0 : stamp;
}

/**
 * Order a board. Price ties break on expiry (the urgent deal first);
 * recency is strictly newest-first.
 */
export function sortAuctions<T extends SortableAuction>(
  rows: readonly T[],
  sort: AuctionSort,
): T[] {
  const listed = [...rows];
  switch (sort) {
    case 'recent':
      return listed.sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt));
    case 'lowest':
      return listed.sort(
        (a, b) =>
          auctionEffectivePrice(a) - auctionEffectivePrice(b) ||
          timestamp(a.expiresAt) - timestamp(b.expiresAt),
      );
    case 'highest':
      return listed.sort(
        (a, b) =>
          auctionEffectivePrice(b) - auctionEffectivePrice(a) ||
          timestamp(a.expiresAt) - timestamp(b.expiresAt),
      );
    case 'ending':
    default:
      return listed.sort((a, b) => timestamp(a.expiresAt) - timestamp(b.expiresAt));
  }
}

/**
 * Parse the `sort` query parameter, accepting the legacy value names from
 * before the WikiDex rename (`price_asc`, `price_desc`, `new`) so older
 * clients keep working.
 */
export function parseAuctionSort(value: unknown): AuctionSort {
  if (value === 'recent' || value === 'new') return 'recent';
  if (value === 'lowest' || value === 'price_asc') return 'lowest';
  if (value === 'highest' || value === 'price_desc') return 'highest';
  return 'ending';
}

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
    return Number.isInteger(amount) && amount >= 0 ? amount : null;
  };
  return { minPrice: parse(query.minPrice), maxPrice: parse(query.maxPrice) };
}

/** True when a listing's effective price falls inside the range. */
export function withinPriceRange(
  auction: Pick<SortableAuction, 'startingBid' | 'currentBid'>,
  range: PriceRange,
): boolean {
  const price = auctionEffectivePrice(auction);
  if (range.minPrice !== null && price < range.minPrice) return false;
  if (range.maxPrice !== null && price > range.maxPrice) return false;
  return true;
}
