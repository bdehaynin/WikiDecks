/**
 * lib/showcase.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the showcase engine: theme catalogue, slot pricing, update
 * parsing (slot picks + theme keys) and pick-vs-strongest display intent.
 */

import { describe, expect, it } from 'vitest';

import {
  parseShowcaseUpdate,
  galleryCountForCards,
  SHOWCASE_BASE_SLOTS,
  SHOWCASE_DEFAULT_THEME,
  SHOWCASE_MAX_SLOTS,
  SHOWCASE_SLOT_COST,
  SHOWCASE_THEMES,
  showcaseDisplayIds,
  showcaseThemeById,
  showcaseUnlockCost,
} from './showcase';

describe('showcase catalogue', () => {
  it('opens every account on the free slate theme', () => {
    expect(SHOWCASE_BASE_SLOTS).toBe(4);
    expect(SHOWCASE_MAX_SLOTS).toBe(40);
    expect(SHOWCASE_SLOT_COST).toBe(1000);
    expect(SHOWCASE_DEFAULT_THEME).toBe('default_slate');
    const slate = showcaseThemeById('default_slate');
    expect(slate?.priceCoins).toBe(0);
    expect(SHOWCASE_THEMES.length).toBeGreaterThanOrEqual(2);
    for (const theme of SHOWCASE_THEMES) {
      expect(theme.frameClass.length).toBeGreaterThan(0);
      expect(theme.swatchClass.length).toBeGreaterThan(0);
    }
  });

  it('resolves known themes and rejects unknown keys', () => {
    expect(showcaseThemeById('golden_legacy')?.name).toBe('Golden Legacy');
    expect(showcaseThemeById('nope')).toBeNull();
  });
});

describe('showcaseUnlockCost', () => {
  it('charges a flat 1,000 coins below the ceiling', () => {
    expect(showcaseUnlockCost(5)).toBeNull();
    expect(showcaseUnlockCost(9)).toBeNull();
  });

  it('returns null once 10 slots are unlocked', () => {
    expect(showcaseUnlockCost(10)).toBeNull();
    expect(showcaseUnlockCost(12)).toBeNull();
  });
});

describe('parseShowcaseUpdate', () => {
  it('accepts partial bodies (omitted = keep stored)', () => {
    expect(parseShowcaseUpdate({})).toEqual({ ok: true, input: {} });
    expect(parseShowcaseUpdate({ themeId: 'ocean_depths' })).toEqual({
      ok: true,
      input: { themeId: 'ocean_depths' },
    });
    expect(parseShowcaseUpdate({ cardIds: [] })).toEqual({
      ok: true,
      input: { cardIds: [] },
    });
  });

  it('accepts ordered picks within the ceiling', () => {
    expect(parseShowcaseUpdate({ cardIds: ['a', 'b'], themeId: 'default_slate' })).toEqual({
      ok: true,
      input: { cardIds: ['a', 'b'], themeId: 'default_slate' },
    });
  });

  it('rejects malformed pick lists', () => {
    expect(parseShowcaseUpdate(null)).toEqual({ ok: false, reason: 'EMPTY_BODY' });
    expect(parseShowcaseUpdate({ cardIds: 'a' })).toEqual({ ok: false, reason: 'BAD_CARDS' });
    expect(parseShowcaseUpdate({ cardIds: ['a', '   '] })).toEqual({
      ok: false,
      reason: 'BAD_CARDS',
    });
    expect(parseShowcaseUpdate({ cardIds: ['a', 'a'] })).toEqual({
      ok: false,
      reason: 'DUPLICATE_CARDS',
    });
    expect(parseShowcaseUpdate({ cardIds: Array.from({ length: 41 }, (_, i) => `c${i}`) })).toEqual(
      { ok: false, reason: 'BAD_CARDS' },
    );
  });

  it('rejects unknown theme keys instead of defaulting', () => {
    expect(parseShowcaseUpdate({ themeId: 'midnight' })).toEqual({
      ok: false,
      reason: 'BAD_THEME',
    });
    expect(parseShowcaseUpdate({ themeId: 42 })).toEqual({ ok: false, reason: 'BAD_THEME' });
  });
});

describe('showcaseDisplayIds', () => {
  it('frames stored picks in order, capped at unlocked slots', () => {
    expect(
      showcaseDisplayIds({ storedIds: ['c', 'a', 'b'], slots: 5, strongestIds: ['x', 'y'] }),
    ).toEqual({ ids: ['c', 'a', 'b'], customized: true });
    expect(
      showcaseDisplayIds({
        storedIds: ['a', 'b', 'c', 'd', 'e', 'f'],
        slots: 5,
        strongestIds: [],
      }),
    ).toEqual({ ids: ['a', 'b', 'c', 'd', 'e', 'f'].slice(0, 5), customized: true });
  });

  it('leaves the showcase empty when nothing was picked', () => {
    expect(showcaseDisplayIds({ storedIds: [], slots: 5, strongestIds: ['x', 'y', 'z'] })).toEqual({
      ids: [],
      customized: false,
    });
  });

  it('dedupes hostile stored lists', () => {
    expect(showcaseDisplayIds({ storedIds: ['a', 'a', 'b'], slots: 5, strongestIds: [] })).toEqual({
      ids: ['a', '', 'b'],
      customized: true,
    });
  });
});

it('preserves explicitly empty slot positions', () => {
  expect(
    showcaseDisplayIds({ storedIds: ['', 'a', '', 'b'], slots: 5, strongestIds: ['x'] }),
  ).toEqual({ ids: ['', 'a', '', 'b'], customized: true });
  expect(parseShowcaseUpdate({ cardIds: ['', 'a', ''] })).toEqual({
    ok: true,
    input: { cardIds: ['', 'a', ''] },
  });
});

it('unlocks named four-slot galleries at the exact reference thresholds', () => {
  expect([0, 1, 4999, 5000, 5001, 10000, 10001, 45001, 1000000].map(galleryCountForCards)).toEqual([
    1, 1, 1, 1, 2, 2, 3, 10, 10,
  ]);
});
