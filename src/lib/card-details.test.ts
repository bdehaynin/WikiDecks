/**
 * lib/card-details.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the card-details helpers: Q-Score recovery, dust value,
 * attribution builders and wishlist list math.
 */

import { describe, expect, it } from 'vitest';

import { DEF_MAX, DEF_MIN } from './scoring';
import {
  attributionText,
  dustValue,
  DUST_COINS,
  isWishlisted,
  parseWishlist,
  qScoreFromDef,
  serialiseWishlist,
  setWishlistNotify,
  toggleWishlist,
  wikipediaArticleUrl,
  WISHLIST_STORAGE_KEY,
} from './card-details';

describe('qScoreFromDef', () => {
  it('inverts the DEF formula exactly at the bounds', () => {
    expect(qScoreFromDef(DEF_MIN)).toBe(0);
    expect(qScoreFromDef(DEF_MAX)).toBe(100);
  });

  it('recovers the midpoint quality', () => {
    expect(qScoreFromDef((DEF_MIN + DEF_MAX) / 2)).toBe(31.5);
  });

  it('clamps out-of-range stats instead of emitting nonsense', () => {
    expect(qScoreFromDef(DEF_MIN - 100)).toBe(0);
    expect(qScoreFromDef(DEF_MAX + 100)).toBe(100);
  });

  it('degrades hostile input to zero', () => {
    expect(qScoreFromDef(NaN)).toBe(0);
    expect(qScoreFromDef(Infinity)).toBe(0);
  });
});

describe('dustValue', () => {
  it('pays by rarity, with Commons at 1 coin', () => {
    expect(DUST_COINS).toBe(1);
    expect(dustValue('COMMON')).toBe(1);
    expect(dustValue('PC')).toBe(1);
    expect(dustValue('RARE')).toBe(3);
    expect(dustValue('SUPER_RARE')).toBe(8);
    expect(dustValue('ULTRA_RARE')).toBe(25);
    expect(dustValue('LEGENDARY')).toBe(100);
  });
});

describe('attribution', () => {
  it('links to the English Wikipedia article with spaces underscored', () => {
    expect(wikipediaArticleUrl('Ada Lovelace')).toBe('https://en.wikipedia.org/wiki/Ada_Lovelace');
    expect(wikipediaArticleUrl('Slayed?')).toBe('https://en.wikipedia.org/wiki/Slayed%3F');
  });

  it('credits CC BY-SA 4.0 with the Wikipedia page as the credit source', () => {
    const text = attributionText();
    expect(text).toContain('CC BY-SA 4.0');
    expect(text).toContain('Wikipedia');
  });

  it('exposes a stable storage key', () => {
    expect(WISHLIST_STORAGE_KEY).toBe('wikidecks:wishlist');
  });
});

describe('wishlist math', () => {
  it('parses stored lists and degrades garbage to empty', () => {
    expect(parseWishlist(null)).toEqual([]);
    expect(parseWishlist('')).toEqual([]);
    expect(parseWishlist('{oops')).toEqual([]);
    expect(parseWishlist('"just-a-string"')).toEqual([]);
    expect(parseWishlist(JSON.stringify([{ cardId: 'c-1', notify: true }, { nope: 1 }]))).toEqual([
      { cardId: 'c-1', notify: true },
    ]);
  });

  it('round-trips through storage', () => {
    const entries = [{ cardId: 'c-1', notify: false }];
    expect(parseWishlist(serialiseWishlist(entries))).toEqual(entries);
  });

  it('toggles with notify defaulting to true, removals dropping the entry', () => {
    const added = toggleWishlist([], 'c-1');
    expect(added).toEqual([{ cardId: 'c-1', notify: true }]);
    expect(isWishlisted(added, 'c-1')).toBe(true);
    expect(toggleWishlist(added, 'c-1')).toEqual([]);
    expect(isWishlisted([], 'c-1')).toBe(false);
  });

  it('flips notify without touching siblings or absent ids', () => {
    const entries = [
      { cardId: 'c-1', notify: true },
      { cardId: 'c-2', notify: false },
    ];
    expect(setWishlistNotify(entries, 'c-1', false)).toEqual([
      { cardId: 'c-1', notify: false },
      { cardId: 'c-2', notify: false },
    ]);
    expect(setWishlistNotify(entries, 'c-9', true)).toEqual(entries);
  });
});
