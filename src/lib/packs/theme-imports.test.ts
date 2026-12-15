import { describe, expect, it } from 'vitest';

import { activeRotation, nextRotatingTheme } from './rotation';
import {
  pickThemeImports,
  themeSeedSkipReason,
  themesToSeed,
  THEME_LOW_TIER_TARGET,
  THEME_RESEED_AFTER_MS,
} from './theme-imports';

const now = new Date('2026-12-16T12:00:00Z');

describe('themesToSeed', () => {
  it('lists the themes on sale, newest first, then next week’s', () => {
    const slugs = themesToSeed(now).map((theme) => theme.slug);
    expect(slugs).toEqual([
      ...activeRotation(now).map((entry) => entry.theme.slug),
      nextRotatingTheme(now)!.theme.slug,
    ]);
    expect(slugs).toHaveLength(4);
    expect(new Set(slugs).size).toBe(4);
  });
});

describe('themeSeedSkipReason', () => {
  const base = { built: true, lowTierCards: 3, lastQueuedAt: null, now };

  it('queues a built theme short of Commons and Uncommons', () => {
    expect(themeSeedSkipReason(base)).toBeNull();
  });

  it('waits until the theme is built', () => {
    expect(themeSeedSkipReason({ ...base, built: false })).toBe('not-built');
  });

  it('stops once the theme holds enough', () => {
    expect(themeSeedSkipReason({ ...base, lowTierCards: THEME_LOW_TIER_TARGET })).toBe('full');
  });

  it('does not list a theme again within a few days', () => {
    const recent = new Date(now.getTime() - THEME_RESEED_AFTER_MS + 60_000);
    const older = new Date(now.getTime() - THEME_RESEED_AFTER_MS - 60_000);
    expect(themeSeedSkipReason({ ...base, lastQueuedAt: recent })).toBe('recent');
    expect(themeSeedSkipReason({ ...base, lastQueuedAt: older })).toBeNull();
  });
});

describe('pickThemeImports', () => {
  it('takes titles from each category in turn', () => {
    const picks = pickThemeImports(
      [
        { category: 'Big', titles: ['A1', 'A2', 'A3', 'A4'] },
        { category: 'Small', titles: ['B1'] },
      ],
      new Set(),
      4,
    );
    expect(picks).toEqual([
      { wikiTitle: 'A1', sourceCategory: 'Big' },
      { wikiTitle: 'B1', sourceCategory: 'Small' },
      { wikiTitle: 'A2', sourceCategory: 'Big' },
      { wikiTitle: 'A3', sourceCategory: 'Big' },
    ]);
  });

  it('skips known titles, repeats, lists and rejected titles', () => {
    const picks = pickThemeImports(
      [
        { category: 'One', titles: ['Known', 'List of dinosaurs', 'Shared', 'Rejected', 'Kept'] },
        { category: 'Two', titles: ['Shared', 'Timeline of Rome', ' '] },
      ],
      new Set(['Known']),
      10,
      (title) => title !== 'Rejected',
    );
    expect(picks).toEqual([
      { wikiTitle: 'Shared', sourceCategory: 'One' },
      { wikiTitle: 'Kept', sourceCategory: 'One' },
    ]);
  });

  it('returns nothing for empty categories or no room', () => {
    expect(pickThemeImports([{ category: 'Empty', titles: [] }], new Set(), 5)).toEqual([]);
    expect(pickThemeImports([{ category: 'One', titles: ['A'] }], new Set(), 0)).toEqual([]);
  });
});
