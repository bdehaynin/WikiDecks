/**
 * lib/favorites.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the favorite lock contract: the shared message/code and
 * the predicate every outbound guard consults.
 */

import { describe, expect, it } from 'vitest';

import { FAVORITE_LOCK_CODE, FAVORITE_LOCK_MESSAGE, isFavorited } from './favorites';

describe('favorite lock contract', () => {
  it('pins the 400 message and machine code', () => {
    expect(FAVORITE_LOCK_MESSAGE).toBe(
      'Favorited cards are locked and cannot be traded, sold, or discarded.',
    );
    expect(FAVORITE_LOCK_CODE).toBe('FAVORITE_LOCKED');
  });
});

describe('isFavorited', () => {
  it('reads the star as the lock', () => {
    expect(isFavorited({ isFavorite: true })).toBe(true);
    expect(isFavorited({ isFavorite: false })).toBe(false);
    expect(isFavorited(null)).toBe(false);
    expect(isFavorited(undefined)).toBe(false);
  });
});
