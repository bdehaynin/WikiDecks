import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  transaction: vi.fn(),
  findUser: vi.fn(),
  findPurchase: vi.fn(),
}));

// Only what the shop, the opening and the cron touch. A read of anything
// else (such as the old build check) fails the test.
vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: mocks.query,
    $transaction: mocks.transaction,
    user: { findUnique: mocks.findUser },
    packPurchase: { findFirst: mocks.findPurchase },
  },
}));

import {
  activeRotation,
  nextRotatingTheme,
  rotatingThemeRuleHash,
  toThemedPack,
} from '@/lib/packs/rotation';
import { openRotatingPack } from './rotating-pack-opening';
import {
  LOCK_WAIT_MS,
  MAX_THEME_MS,
  refreshRotatingThemes,
  rotatingThemeShowcase,
} from './rotating-themes';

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
  mocks.transaction.mockImplementation(async (run: (tx: unknown) => Promise<unknown>) =>
    run({ $queryRaw: mocks.query }),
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

  it('rebuilds next week theme first, then every theme on sale, one at a time', async () => {
    const expected = [
      nextRotatingTheme(NOW)?.theme.slug,
      ...activeRotation(NOW).map((item) => item.theme.slug),
    ].filter(Boolean);
    const results = await refreshRotatingThemes(NOW);
    expect(results.map((result) => result.slug)).toEqual(expected);
    expect(results.every((result) => result.status === 'built' && result.cards === 12)).toBe(true);
    expect(rebuilds()).toHaveLength(expected.length);
  });

  it('skips a theme built in the last hours with the same rules', async () => {
    const next = nextRotatingTheme(NOW)!.theme;
    mocks.query.mockImplementation(async (strings: readonly string[]) => {
      const sql = strings.join('?');
      if (sql.includes('rotating_theme_builds')) {
        return [{ slug: next.slug, ruleHash: rotatingThemeRuleHash(next) }];
      }
      return sql.includes('rebuild_rotating_theme_cards') ? [{ written: 12 }] : [];
    });
    const results = await refreshRotatingThemes(NOW);
    expect(results[0]).toEqual({ slug: next.slug, status: 'fresh' });
    expect(rebuilds()).toHaveLength(activeRotation(NOW).length);

    vi.clearAllMocks();
    await refreshRotatingThemes(NOW, { force: true });
    expect(rebuilds()).toHaveLength(activeRotation(NOW).length + 1);
  });

  it('rebuilds a theme whose rules changed since its last build', async () => {
    const next = nextRotatingTheme(NOW)!.theme;
    mocks.query.mockImplementation(async (strings: readonly string[]) => {
      const sql = strings.join('?');
      if (sql.includes('rotating_theme_builds')) return [{ slug: next.slug, ruleHash: 'old' }];
      return sql.includes('rebuild_rotating_theme_cards') ? [{ written: 12 }] : [];
    });
    const results = await refreshRotatingThemes(NOW);
    expect(results[0]).toMatchObject({ slug: next.slug, status: 'built' });
  });

  it('gives each rebuild a database time limit: its own cap, or the deadline if sooner', async () => {
    const limitsOf = (setting: string) =>
      mocks.query.mock.calls
        .filter(([strings]) => (strings as readonly string[]).join('?').includes(setting))
        .map(([, value]) => value);

    const results = await refreshRotatingThemes(NOW, { deadline: 200_000, clock: () => 0 });
    expect(results.every((result) => result.status === 'built')).toBe(true);
    expect(limitsOf('statement_timeout')).toEqual(results.map(() => String(MAX_THEME_MS)));
    expect(limitsOf('lock_timeout')).toEqual(results.map(() => String(LOCK_WAIT_MS)));
    // Prisma's own limit (5 s by default) must not end before the database's.
    for (const [, options] of mocks.transaction.mock.calls)
      expect(options.timeout).toBeGreaterThan(MAX_THEME_MS);

    vi.clearAllMocks();
    await refreshRotatingThemes(NOW, { deadline: 60_000, clock: () => 0 });
    expect(limitsOf('statement_timeout')[0]).toBe('60000');
  });

  it('still builds the other themes when one runs into its time cap', async () => {
    let now = 0;
    let first = true;
    mocks.query.mockImplementation(async (strings: readonly string[]) => {
      if (!strings.join('?').includes('rebuild_rotating_theme_cards')) return [];
      if (first) {
        first = false;
        now += MAX_THEME_MS;
        throw new Error('canceling statement due to statement timeout');
      }
      now += 10_000;
      return [{ written: 12 }];
    });
    await expect(
      refreshRotatingThemes(NOW, { deadline: 240_000, clock: () => now }),
    ).rejects.toThrow('statement timeout');
    expect(rebuilds()).toHaveLength(activeRotation(NOW).length + 1);
  });

  it('starts no theme without enough time left and keeps its list', async () => {
    let now = 0;
    // Each rebuild takes 100 s: the first fits, the others would not.
    mocks.query.mockImplementation(async (strings: readonly string[]) => {
      if (!strings.join('?').includes('rebuild_rotating_theme_cards')) return [];
      now += 100_000;
      return [{ written: 12 }];
    });
    const results = await refreshRotatingThemes(NOW, { deadline: 140_000, clock: () => now });
    expect(results.map((result) => result.status)).toEqual([
      'built',
      ...activeRotation(NOW).map(() => 'out-of-time'),
    ]);
    expect(rebuilds()).toHaveLength(1);
  });

  it('still builds the other themes when one fails, and reports the failure', async () => {
    let failed = false;
    mocks.query.mockImplementation(async (strings: readonly string[]) => {
      if (!strings.join('?').includes('rebuild_rotating_theme_cards')) return [];
      if (!failed) {
        failed = true;
        throw new Error('one theme failed');
      }
      return [{ written: 12 }];
    });
    await expect(refreshRotatingThemes(NOW)).rejects.toThrow('one theme failed');
    const themes = activeRotation(NOW).length + (nextRotatingTheme(NOW) ? 1 : 0);
    expect(rebuilds()).toHaveLength(themes);
  });
});
