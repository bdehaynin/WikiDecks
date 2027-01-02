/** Unit tests for what a board's address asks for. */

import { describe, expect, it } from 'vitest';

import { DEFAULT_AUCTION_SORT, parseAuctionSort, parsePriceRange } from './market';

describe('parseAuctionSort', () => {
  it('accepts the documented values and defaults to ending soon', () => {
    expect(parseAuctionSort('ending')).toBe('ending');
    expect(parseAuctionSort('recent')).toBe('recent');
    expect(parseAuctionSort('lowest')).toBe('lowest');
    expect(parseAuctionSort('highest')).toBe('highest');
    expect(parseAuctionSort('budget')).toBe('budget');
    expect(parseAuctionSort('wished')).toBe('wished');
    expect(parseAuctionSort('missing')).toBe('missing');
    expect(parseAuctionSort('friends')).toBe('friends');
    expect(parseAuctionSort('sets')).toBe('sets');
    expect(parseAuctionSort('garbage')).toBe(DEFAULT_AUCTION_SORT);
    expect(parseAuctionSort(null)).toBe(DEFAULT_AUCTION_SORT);
  });

  it('honours legacy value names', () => {
    expect(parseAuctionSort('new')).toBe('recent');
    expect(parseAuctionSort('price_asc')).toBe('lowest');
    expect(parseAuctionSort('price_desc')).toBe('highest');
  });
});

describe('parsePriceRange', () => {
  it('reads both ends, leaves out what is no price, and fits the price columns', () => {
    expect(parsePriceRange({ minPrice: '100', maxPrice: '1000' })).toEqual({
      minPrice: 100,
      maxPrice: 1000,
    });
    expect(parsePriceRange({ minPrice: '-5', maxPrice: 'cheap' })).toEqual({
      minPrice: null,
      maxPrice: null,
    });
    expect(parsePriceRange({ maxPrice: '99999999999' }).maxPrice).toBe(2_147_483_647);
  });
});
