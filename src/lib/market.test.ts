/**
 * lib/market.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for marketplace pricing and sorting.
 *
 * The board route sorts with these functions, so the ordering players see
 * is pinned here - especially the effective-price rule that keeps unbid
 * listings out of the bargain basement.
 */

import { describe, expect, it } from 'vitest';

import {
  auctionEffectivePrice,
  DEFAULT_AUCTION_SORT,
  parseAuctionSort,
  sortAuctions,
  type SortableAuction,
} from './market';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 9, 7, 12);

function listing(overrides: Partial<SortableAuction> = {}): SortableAuction {
  return {
    startingBid: 50,
    currentBid: 0,
    expiresAt: new Date(T0 + DAY),
    createdAt: new Date(T0 - DAY),
    ...overrides,
  };
}

describe('auctionEffectivePrice', () => {
  it('uses the standing bid once bidding starts', () => {
    expect(auctionEffectivePrice({ startingBid: 50, currentBid: 120 })).toBe(120);
  });

  it('falls back to the reserve while nobody has bid', () => {
    expect(auctionEffectivePrice({ startingBid: 50, currentBid: 0 })).toBe(50);
  });
});

describe('parseAuctionSort', () => {
  it('accepts the documented values and defaults to ending soon', () => {
    expect(parseAuctionSort('ending')).toBe('ending');
    expect(parseAuctionSort('recent')).toBe('recent');
    expect(parseAuctionSort('lowest')).toBe('lowest');
    expect(parseAuctionSort('highest')).toBe('highest');
    expect(parseAuctionSort('garbage')).toBe(DEFAULT_AUCTION_SORT);
    expect(parseAuctionSort(null)).toBe(DEFAULT_AUCTION_SORT);
  });

  it('honours legacy value names', () => {
    expect(parseAuctionSort('new')).toBe('recent');
    expect(parseAuctionSort('price_asc')).toBe('lowest');
    expect(parseAuctionSort('price_desc')).toBe('highest');
  });
});

describe('sortAuctions', () => {
  const cheap = { ...listing(), startingBid: 10 };
  const pricey = { ...listing(), startingBid: 10, currentBid: 300 };

  it('ranks unbid listings by reserve, not as free', () => {
    const ordered = sortAuctions([pricey, cheap], 'lowest');
    expect(ordered[0]).toEqual(cheap);
    expect(sortAuctions([pricey, cheap], 'highest')[0]).toEqual(pricey);
  });

  it('ends soonest first', () => {
    const later = listing({ expiresAt: new Date(T0 + 2 * DAY) });
    const sooner = listing({ expiresAt: new Date(T0 + DAY) });
    expect(sortAuctions([later, sooner], 'ending')[0]).toEqual(sooner);
  });

  it('lists newest first', () => {
    const older = listing({ createdAt: new Date(T0 - 2 * DAY) });
    const newer = listing({ createdAt: new Date(T0 - DAY) });
    expect(sortAuctions([older, newer], 'recent')[0]).toEqual(newer);
  });

  it('breaks price ties by expiry', () => {
    const a = listing({ startingBid: 50, expiresAt: new Date(T0 + 2 * DAY) });
    const b = listing({ startingBid: 50, expiresAt: new Date(T0 + DAY) });
    expect(sortAuctions([a, b], 'lowest')[0]).toEqual(b);
  });
});
