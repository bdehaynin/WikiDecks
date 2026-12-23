import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  findUser: vi.fn(),
  findPurchase: vi.fn(),
}));

// Only what the shop, the opening and the cron touch. A read of anything
// else (such as the old build check) fails the test.
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: mocks.query,
    user: { findUnique: mocks.findUser },
    packPurchase: { findFirst: mocks.findPurchase },
  },
}));

import { activeRotation, nextRotatingTheme, toThemedPack } from '@/lib/packs/rotation';
import { openRotatingPack } from './rotating-pack-opening';
import { refreshRotatingThemes, rotatingThemeShowcase } from './rotating-themes';

const NOW = new Date('2026-12-16T12:00:00Z');

/** SQL text of each raw query, placeholders joined back in. */
function queries(): string[] {
  return mocks.query.mock.calls.map(([strings]) => (strings as readonly string[]).join('?'));
}

const rebuilds = () => queries().filter((sql) => sql.includes('rebuild_rotating_theme_cards'));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.query.mockImplementation(async (strings: readonly string[]) =>
    strings.join('?').includes('rebuild_rotating_theme_cards') ? [{ written: 12 }] : [],
  );
  mocks.findUser.mockResolvedValue({ coins: 10_000 });
  mocks.findPurchase.mockResolvedValue(null);
});

describe('rotating theme lists are built only by the daily job', () => {
  const entry = activeRotation(NOW)[0]!;

  it('shows a theme from its existing list without rebuilding it', async () => {
    const showcase = await rotatingThemeShowcase(entry.theme, 'RARE');
    expect(rebuilds()).toEqual([]);
    // No list yet: the shop shows an empty theme instead of waiting on a scan.
    expect(showcase.totalCards).toBe(0);
    expect(showcase.headline).toBeNull();
  });

  it('refuses a pack from a theme with no list instead of building it', async () => {
    const response = await openRotatingPack('player-1', toThemedPack(entry), null);
    expect(rebuilds()).toEqual([]);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'THEME_POOL_TOO_SMALL' });
  });

  it('quotes half price for a player first pack of the theme', async () => {
    const pack = toThemedPack(entry);
    const response = await openRotatingPack('player-1', pack, pack.cost);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'PRICE_CHANGED', cost: pack.cost / 2 });
  });

  it('quotes the full price once the player has opened the theme', async () => {
    mocks.findPurchase.mockResolvedValue({ id: 'earlier' });
    const pack = toThemedPack(entry);
    const response = await openRotatingPack('player-1', pack, pack.cost / 2);
    expect(await response.json()).toMatchObject({ code: 'PRICE_CHANGED', cost: pack.cost });
  });

  it('rebuilds every theme on sale and next week theme, one at a time', async () => {
    const expected = [
      ...activeRotation(NOW).map((item) => item.theme.slug),
      nextRotatingTheme(NOW)?.theme.slug,
    ].filter(Boolean);
    const results = await refreshRotatingThemes(NOW);
    expect(results.map((result) => result.slug)).toEqual(expected);
    expect(results.every((result) => result.cards === 12)).toBe(true);
    expect(rebuilds()).toHaveLength(expected.length);
  });

  it('still builds the other themes when one fails, and reports the failure', async () => {
    mocks.query.mockRejectedValueOnce(new Error('one theme failed'));
    await expect(refreshRotatingThemes(NOW)).rejects.toThrow('one theme failed');
    const themes = activeRotation(NOW).length + (nextRotatingTheme(NOW) ? 1 : 0);
    expect(rebuilds()).toHaveLength(themes);
  });
});
