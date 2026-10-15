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
import { ensurePackStock, mintPackDiscoveryCard } from '@/lib/server/pack-resolver';
import { STANDARD_BOOSTER_DEFINITION, STANDARD_BOOSTER_CARD_COUNT } from '@/lib/packs';
import { openStandardBooster } from './pack-opener';

vi.mock('@/lib/server/cards', () => ({ getPackDrawPool: vi.fn() }));
vi.mock('@/lib/server/pack-resolver', () => ({
  ensurePackStock: vi.fn(),
  mintPackDiscoveryCard: vi.fn(),
}));

const mockedPool = vi.mocked(getPackDrawPool);
const mockedTopUp = vi.mocked(ensurePackStock);
const mockedDiscovery = vi.mocked(mintPackDiscoveryCard);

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
    // Published: 60% Common, 0.4% Legendary. Wide tolerance bands - the
    // seeded stream is fixed, so these never flap, but they must stay far
    // from the reported "more Legendary than Common" inversion.
    expect(commons / dealt).toBeGreaterThan(0.45);
    expect(legendaries / dealt).toBeLessThan(0.03);
    expect(commons).toBeGreaterThan(legendaries * 10);
  });

  it('reports an empty catalogue instead of dealing air', async () => {
    mockedPool.mockResolvedValue(catalogue([]));
    const opening = await openStandardBooster('empty-catalogue');
    expect(opening.cards).toHaveLength(0);
    expect(opening.notice).toMatch(/empty/i);
  });

  it('guarantees one fresh article when its natural rarity matches a rolled slot', async () => {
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
    mockedDiscovery.mockImplementation(async (requested) => {
      const matchingRarity = requested[0];
      return matchingRarity ? poolCard('fresh-wikipedia-article', matchingRarity) : null;
    });

    const opening = await openStandardBooster('fresh-article');

    const discoveryIndex = opening.cards.findIndex((card) => card.id === 'fresh-wikipedia-article');
    expect(opening.cards.filter((card) => card.id === 'fresh-wikipedia-article')).toHaveLength(1);
    expect(opening.deliveredRarities[discoveryIndex]).toBe(opening.cards[discoveryIndex]?.rarity);
    expect(opening.cards).toHaveLength(STANDARD_BOOSTER_CARD_COUNT);
  });
});
