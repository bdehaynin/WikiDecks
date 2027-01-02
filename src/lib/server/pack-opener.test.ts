/**
 * lib/server/pack-opener.test.ts
 * ---------------------------------------------------------------------------
 * Deal-path tests for pack openings: the catalogue bills itself by stored
 * tier, empty tiers walk DOWN (never up), and short packs stay honest.
 *
 * The catalogue and the live top-up are mocked - what this pins is the
 * dealing contract: no delivered card may outrank its request, Commons
 * dominate a stocked pool, and an empty low tier shortens the pack instead
 * of minting rarity out of thin air.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { rarityRank, type RarityTier } from '@/lib/scoring';
import type { DisplayCard } from '@/lib/server/cards';
import { getPackDrawPool } from '@/lib/server/cards';
import {
  ensurePackStock,
  mintPackDiscoveryCard,
  restockPackCatalogue,
} from '@/lib/server/pack-resolver';
import {
  FIRST_PACK_GUARANTEED_MINIMUM,
  STANDARD_BOOSTER_CARD_COUNT,
  STANDARD_BOOSTER_DEFINITION,
} from '@/lib/packs';
import { openStandardBooster } from './pack-opener';

vi.mock('@/lib/server/cards', () => ({ getPackDrawPool: vi.fn() }));
vi.mock('@/lib/server/pack-resolver', () => ({
  ensurePackStock: vi.fn(),
  mintPackDiscoveryCard: vi.fn(),
  restockPackCatalogue: vi.fn().mockResolvedValue(undefined),
}));

const mockedPool = vi.mocked(getPackDrawPool);
const mockedTopUp = vi.mocked(ensurePackStock);
const mockedDiscovery = vi.mocked(mintPackDiscoveryCard);
const mockedRestock = vi.mocked(restockPackCatalogue);

function poolCard(id: string, rarity: RarityTier): DisplayCard {
  return {
    id,
    wikiTitle: `Article ${id}`,
    displayTitle: `Article ${id}`,
    snippet: `${id} snippet.`,
    imageUrl: null,
    rarity,
    rarityLabel: rarity,
    raritySlug: rarity.toLowerCase(),
    atk: 40,
    def: 30,
    power: 70,
    pageviews: 100,
    categories: [],
    pageUrl: `https://en.wikipedia.org/wiki/Article_${id}`,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  };
}

function poolOf(entries: Array<[RarityTier, number]>): DisplayCard[] {
  const cards: DisplayCard[] = [];
  for (const [rarity, count] of entries) {
    for (let i = 0; i < count; i += 1) cards.push(poolCard(`${rarity}-${i}`, rarity));
  }
  return cards;
}

function catalogue(cards: DisplayCard[]) {
  return { cards, source: 'database', totalCount: cards.length, notice: null } as const;
}

/** Every delivered tier must fit under a distinct requested tier. */
function honorsRequests(requested: RarityTier[], delivered: RarityTier[]): boolean {
  const want = [...requested].map(rarityRank).sort((a, b) => b - a);
  const got = [...delivered].map(rarityRank).sort((a, b) => b - a);
  return got.every((tier, index) => tier <= (want[index] as number));
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedTopUp.mockResolvedValue({ minted: [] } as never);
  mockedDiscovery.mockResolvedValue(null);
});

describe('openStandardBooster dealing', () => {
  it('does not wait for source-index Wikipedia materialization before dealing', async () => {
    mockedPool.mockResolvedValue(
      catalogue(
        poolOf([
          ['COMMON', 20],
          ['PC', 10],
          ['RARE', 5],
        ]),
      ),
    );

    const opening = await openStandardBooster('materialize-source-index');

    expect(opening.cards).toHaveLength(STANDARD_BOOSTER_CARD_COUNT);
    expect(mockedPool).toHaveBeenCalledWith({
      seed: `${STANDARD_BOOSTER_DEFINITION.id}:materialize-source-index`,
      maxCards: STANDARD_BOOSTER_CARD_COUNT,
    });
  });

  it('scopes the seeded candidate window to this pack and its maximum slot count', async () => {
    mockedPool.mockResolvedValue(catalogue(poolOf([['COMMON', 5]])));
    await openStandardBooster('cursor-seed');

    expect(mockedPool).toHaveBeenCalledWith({
      seed: `${STANDARD_BOOSTER_DEFINITION.id}:cursor-seed`,
      maxCards: STANDARD_BOOSTER_CARD_COUNT,
    });
  });

  it('never upgrades: starved low tiers walk down or shorten, never up', async () => {
    // Top-heavy pool with nothing below Ultra Rare: every Common roll must
    // come back empty rather than as a Legendary.
    mockedPool.mockResolvedValue(
      catalogue(
        poolOf([
          ['ULTRA_RARE', 5],
          ['LEGENDARY', 5],
        ]),
      ),
    );
    for (let seed = 0; seed < 50; seed += 1) {
      const opening = await openStandardBooster(`starved-${seed}`);
      expect(
        honorsRequests(opening.requestedRarities, opening.deliveredRarities),
        `seed starved-${seed}: requested ${opening.requestedRarities} delivered ${opening.deliveredRarities}`,
      ).toBe(true);
      expect(
        opening.deliveredRarities.filter((tier) => tier === 'LEGENDARY').length,
      ).toBeLessThanOrEqual(
        opening.requestedRarities.filter((tier) => tier === 'LEGENDARY').length,
      );
    }
  });

  it('repeats a card at or below the roll when too few are left, and still fills the pack', async () => {
    mockedPool.mockResolvedValue(catalogue(poolOf([['COMMON', 2]])));
    const opening = await openStandardBooster('two-cards-left');
    expect(opening.cards).toHaveLength(STANDARD_BOOSTER_CARD_COUNT);
    expect(new Set(opening.cards.map((card) => card.id)).size).toBe(2);
    expect(new Set(opening.deliveredRarities)).toEqual(new Set(['COMMON']));
  });

  it('deals Commons by the published odds on a stocked pool', async () => {
    mockedPool.mockResolvedValue(
      catalogue(
        poolOf([
          ['COMMON', 30],
          ['PC', 12],
          ['RARE', 8],
          ['SUPER_RARE', 4],
          ['ULTRA_RARE', 2],
          ['LEGENDARY', 2],
        ]),
      ),
    );
    let commons = 0;
    let legendaries = 0;
    let dealt = 0;
    for (let seed = 0; seed < 200; seed += 1) {
      const opening = await openStandardBooster(`stocked-${seed}`);
      expect(opening.cards).toHaveLength(5);
      for (const tier of opening.deliveredRarities) {
        dealt += 1;
        if (tier === 'COMMON') commons += 1;
        if (tier === 'LEGENDARY') legendaries += 1;
      }
      expect(honorsRequests(opening.requestedRarities, opening.deliveredRarities)).toBe(true);
    }
    // WikiMasters-matched base rates: 71.799% Common and 0.061% Legendary.
    // The Uncommon floor can upgrade an all-Common lineup, so observed Common
    // is slightly lower than its base rate; the seeded sample is deterministic.
    expect(commons / dealt).toBeGreaterThan(0.45);
    expect(legendaries / dealt).toBeLessThan(0.002);
    expect(commons).toBeGreaterThan(legendaries * 10);
  });

  it('puts a Super Rare or better in every first pack', async () => {
    mockedPool.mockResolvedValue(
      catalogue(
        poolOf([
          ['COMMON', 30],
          ['PC', 12],
          ['RARE', 8],
          ['SUPER_RARE', 4],
          ['ULTRA_RARE', 2],
          ['LEGENDARY', 2],
        ]),
      ),
    );
    for (let seed = 0; seed < 100; seed += 1) {
      const opening = await openStandardBooster(`first-${seed}`, FIRST_PACK_GUARANTEED_MINIMUM);
      expect(opening.cards).toHaveLength(5);
      // Sorted from Common up: the best card comes last.
      expect(['SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY']).toContain(opening.deliveredRarities.at(-1));
    }
  });

  it('reports an empty catalogue instead of dealing air', async () => {
    mockedPool.mockResolvedValue(catalogue([]));
    const opening = await openStandardBooster('empty-catalogue');
    expect(opening.cards).toHaveLength(0);
    expect(opening.notice).toMatch(/empty/i);
  });

  it('restocks the catalogue in the background without delaying the deal', async () => {
    mockedPool.mockResolvedValue(
      catalogue(
        poolOf([
          ['COMMON', 30],
          ['PC', 12],
          ['RARE', 8],
          ['SUPER_RARE', 4],
          ['ULTRA_RARE', 2],
          ['LEGENDARY', 2],
        ]),
      ),
    );

    const opening = await openStandardBooster('fresh-article');

    // The opening deals local stock only; the restock (top-ups plus the
    // fresh discovery) runs detached for future packs.
    expect(opening.cards).toHaveLength(STANDARD_BOOSTER_CARD_COUNT);
    await vi.waitFor(() => expect(mockedRestock).toHaveBeenCalled());
  });

  it('restocks by the size of the catalogue, not of the few cards drawn', async () => {
    mockedPool.mockResolvedValue({
      ...catalogue(poolOf([['COMMON', 5]])),
      stockByTier: { COMMON: 500_000, LEGENDARY: 3 },
    });
    await openStandardBooster('large-catalogue');
    await vi.waitFor(() => expect(mockedRestock).toHaveBeenCalled());
    expect(mockedRestock.mock.calls[0]?.[1]).toMatchObject({
      COMMON: 500_000,
      LEGENDARY: 3,
      RARE: 0,
    });
  });
});
