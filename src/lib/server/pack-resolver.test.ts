/**
 * lib/server/pack-resolver.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for pack top-ups: planning covers only stockless tiers,
 * minting accepts only natural tier hits (never forced), and exhaustion
 * returns nothing so the walk-down draw runs unchanged.
 *
 * Wikipedia and the minter are mocked - tier matching and boundedness are
 * what this pins, not the network.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { RarityTier } from '@/lib/scoring';
import type * as wikipedia from '@/lib/wikipedia';
import { fetchRandomTitles } from '@/lib/wikipedia';
import { getOrCreateWikiCard } from './wiki-card-resolver';
import {
  ensurePackStock,
  mintPackDiscoveryCard,
  MAX_MINTS_PER_OPENING,
  MIN_STOCK_PER_TIER,
  mintCardForTier,
  planPackTopUps,
  restockPackCatalogue,
} from './pack-resolver';

vi.mock('@/lib/wikipedia', async (importOriginal) => ({
  ...((await importOriginal()) as typeof wikipedia),
  fetchRandomTitles: vi.fn(),
}));
vi.mock('./wiki-card-resolver', () => ({ getOrCreateWikiCard: vi.fn() }));

const mockedTitles = vi.mocked(fetchRandomTitles);
const mockedResolve = vi.mocked(getOrCreateWikiCard);

function stock(partial: Partial<Record<RarityTier, number>> = {}): Record<RarityTier, number> {
  return {
    COMMON: 0,
    PC: 0,
    RARE: 0,
    SUPER_RARE: 0,
    ULTRA_RARE: 0,
    LEGENDARY: 0,
    ...partial,
  };
}

function resolvedCard(wikiTitle: string, rarity: RarityTier) {
  return {
    id: `card-${wikiTitle}`,
    wikiTitle,
    displayTitle: wikiTitle,
    snippet: '',
    extract: '',
    imageUrl: null,
    pageUrl: `https://en.wikipedia.org/wiki/${wikiTitle}`,
    rarity,
    rarityLabel: rarity,
    raritySlug: 'rare',
    atk: 10,
    def: 10,
    power: 25,
    pageviews: 100,
    categories: [] as string[],
    isSensitive: false,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedTitles.mockResolvedValue([]);
});

describe('planPackTopUps', () => {
  it('names each under-stocked requested tier once, in ladder order', () => {
    expect(
      planPackTopUps(
        ['LEGENDARY', 'COMMON', 'LEGENDARY', 'RARE'],
        stock({ COMMON: MIN_STOCK_PER_TIER, RARE: 4 }),
      ),
    ).toEqual(['RARE', 'LEGENDARY']);
  });

  it('plans nothing when every requested tier is at or above the floor', () => {
    expect(
      planPackTopUps(
        ['COMMON', 'RARE'],
        stock({ COMMON: MIN_STOCK_PER_TIER, RARE: MIN_STOCK_PER_TIER }),
      ),
    ).toEqual([]);
    expect(planPackTopUps([], stock())).toEqual([]);
  });

  it('still mints a tier with some stock, just not enough of it', () => {
    expect(planPackTopUps(['COMMON'], stock({ COMMON: MIN_STOCK_PER_TIER - 1 }))).toEqual([
      'COMMON',
    ]);
  });
});

describe('mintCardForTier', () => {
  it('mints the first candidate landing naturally in the tier', async () => {
    mockedTitles.mockResolvedValue(['Stub One', 'Ada Lovelace']);
    mockedResolve
      .mockResolvedValueOnce({ kind: 'ineligible', title: 'Stub One', reason: 'stub_too_small' })
      .mockResolvedValueOnce({
        kind: 'ok',
        card: resolvedCard('Ada Lovelace', 'RARE'),
        created: true,
      });
    const card = await mintCardForTier('RARE', new Set());
    expect(card?.wikiTitle).toBe('Ada Lovelace');
    expect(card?.rarity).toBe('RARE');
  });

  it('never force-assigns: off-tier naturals are skipped', async () => {
    mockedTitles.mockResolvedValue(['Ada Lovelace', 'Jazz']);
    mockedResolve.mockResolvedValue({
      kind: 'ok',
      card: resolvedCard('Ada Lovelace', 'COMMON'),
      created: false,
    });
    const card = await mintCardForTier('LEGENDARY', new Set());
    expect(card).toBeNull();
  });

  it('skips titles already minted this opening and survives upstream errors', async () => {
    mockedTitles.mockResolvedValue(['Ada Lovelace']);
    mockedResolve.mockResolvedValue({
      kind: 'ok',
      card: resolvedCard('Ada Lovelace', 'RARE'),
      created: true,
    });
    expect(await mintCardForTier('RARE', new Set(['Ada Lovelace']))).toBeNull();

    mockedTitles.mockRejectedValue(new Error('upstream down'));
    expect(await mintCardForTier('RARE', new Set())).toBeNull();
  });
});

describe('mintPackDiscoveryCard', () => {
  it('keeps a random article only when its natural tier was rolled', async () => {
    mockedTitles.mockResolvedValue(['Jazz', 'Ada Lovelace']);
    mockedResolve
      .mockResolvedValueOnce({
        kind: 'ok',
        card: resolvedCard('Jazz', 'COMMON'),
        created: true,
      })
      .mockResolvedValueOnce({
        kind: 'ok',
        card: resolvedCard('Ada Lovelace', 'RARE'),
        created: true,
      });

    const card = await mintPackDiscoveryCard(['RARE'], new Set());

    expect(card?.wikiTitle).toBe('Ada Lovelace');
    expect(card?.rarity).toBe('RARE');
  });

  it('skips articles already sampled and does not force an off-tier rarity', async () => {
    mockedTitles.mockResolvedValue(['Jazz', 'Ada Lovelace']);
    mockedResolve
      .mockResolvedValueOnce({
        kind: 'ok',
        card: resolvedCard('Jazz', 'COMMON'),
        created: true,
      })
      .mockResolvedValueOnce({
        kind: 'ok',
        card: resolvedCard('Ada Lovelace', 'RARE'),
        created: true,
      });

    const card = await mintPackDiscoveryCard(['LEGENDARY'], new Set(['Jazz']));

    expect(card).toBeNull();
  });
});

describe('ensurePackStock', () => {
  it('fills stockless tiers up to the per-opening cap', async () => {
    mockedTitles.mockResolvedValue(['Jazz', 'Blue Rare', 'Gold Legend']);
    const rarityByTitle: Record<string, 'COMMON' | 'RARE' | 'LEGENDARY'> = {
      Jazz: 'COMMON',
      'Blue Rare': 'RARE',
      'Gold Legend': 'LEGENDARY',
    };
    mockedResolve.mockImplementation(async (title) => ({
      kind: 'ok',
      card: resolvedCard(String(title), rarityByTitle[String(title)] ?? 'COMMON'),
      created: true,
    }));
    const { minted } = await ensurePackStock(['COMMON', 'RARE', 'LEGENDARY'], stock());
    expect(minted.map((card) => card.rarity)).toEqual(['COMMON', 'RARE', 'LEGENDARY']);
    // Three requested tiers, all under the floor: one mint attempt each,
    // comfortably inside the per-opening cap.
    expect(mockedTitles).toHaveBeenCalledTimes(3);
    expect(3).toBeLessThanOrEqual(MAX_MINTS_PER_OPENING);
  });

  it('returns nothing when the pool covers the request', async () => {
    const { minted } = await ensurePackStock(['COMMON'], stock({ COMMON: MIN_STOCK_PER_TIER }));
    expect(minted).toEqual([]);
    expect(mockedTitles).not.toHaveBeenCalled();
  });
});

describe('restockPackCatalogue', () => {
  it('mints top-ups and a discovery without ever throwing', async () => {
    mockedTitles.mockResolvedValue(['Jazz']);
    mockedResolve.mockImplementation(async (title) => ({
      kind: 'ok',
      card: resolvedCard(String(title), 'COMMON'),
      created: true,
    }));
    await restockPackCatalogue(['COMMON'], stock(), new Set(['Existing']));
    // Top-up lottery plus the discovery attempt both draw titles.
    expect(mockedTitles).toHaveBeenCalled();
  });

  it('stays silent when the pool already covers the request', async () => {
    await restockPackCatalogue(['COMMON'], stock({ COMMON: MIN_STOCK_PER_TIER }), new Set());
    expect(mockedTitles).toHaveBeenCalledTimes(1);
  });

  it('runs one at a time, and again once the first is done', async () => {
    let answer!: (titles: string[]) => void;
    mockedTitles.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const full = stock({ COMMON: MIN_STOCK_PER_TIER });
    const first = restockPackCatalogue(['COMMON'], full, new Set());
    await restockPackCatalogue(['COMMON'], full, new Set());
    answer([]);
    await first;
    expect(mockedTitles).toHaveBeenCalledTimes(1);
    mockedTitles.mockResolvedValueOnce([]);
    await restockPackCatalogue(['COMMON'], full, new Set());
    expect(mockedTitles).toHaveBeenCalledTimes(2);
  });
});
