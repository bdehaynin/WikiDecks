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
import { STANDARD_BOOSTER_DEFINITION, STANDARD_BOOSTER_CARD_COUNT } from '@/lib/packs';
import { getActiveSourceIndex, getSourceIndexArticleAtRank } from './catalogue-source-index';
import { getOrCreateWikiCard } from './wiki-card-resolver';
import { openStandardBooster } from './pack-opener';

vi.mock('@/lib/server/cards', () => ({ getPackDrawPool: vi.fn() }));
vi.mock('@/lib/server/pack-resolver', () => ({
  ensurePackStock: vi.fn(),
  mintPackDiscoveryCard: vi.fn(),
  restockPackCatalogue: vi.fn().mockResolvedValue(undefined),
  toPackDisplayCard: vi.fn((card) => card),
}));
vi.mock('./catalogue-source-index', () => ({
  getActiveSourceIndex: vi.fn().mockResolvedValue(null),
  getSourceIndexArticleAtRank: vi.fn(),
}));
vi.mock('./wiki-card-resolver', () => ({ getOrCreateWikiCard: vi.fn() }));

const mockedPool = vi.mocked(getPackDrawPool);
const mockedTopUp = vi.mocked(ensurePackStock);
const mockedDiscovery = vi.mocked(mintPackDiscoveryCard);
const mockedRestock = vi.mocked(restockPackCatalogue);
const mockedActiveSource = vi.mocked(getActiveSourceIndex);
const mockedSourceArticle = vi.mocked(getSourceIndexArticleAtRank);
const mockedResolveCard = vi.mocked(getOrCreateWikiCard);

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
  mockedActiveSource.mockResolvedValue(null);
  mockedTopUp.mockResolvedValue({ minted: [] } as never);
  mockedDiscovery.mockResolvedValue(null);
});

describe('openStandardBooster dealing', () => {
  it('materializes each awarded title from the complete source index', async () => {
    mockedActiveSource.mockResolvedValue({
      id: 'snapshot',
      eligibleArticles: 1000,
      chunkSize: 4096,
      counts: {
        COMMON: 500,
        PC: 200,
        RARE: 150,
        SUPER_RARE: 80,
        ULTRA_RARE: 50,
        LEGENDARY: 20,
      },
      thresholds: [],
      windowStart: new Date('2026-01-01T00:00:00Z'),
      windowEnd: new Date('2026-01-30T00:00:00Z'),
    });
    mockedSourceArticle.mockImplementation(async (rarity, rank) => ({
      pageId: rank + 1,
      wikiTitle: `Indexed ${rarity} ${rank}`,
      views: 100,
      articleBytes: 1000,
    }));
    mockedResolveCard.mockImplementation(async (title) => ({
      kind: 'ok',
      created: true,
      card: {
        ...poolCard(String(title), String(title).split(' ')[1] as RarityTier),
        id: `db-${title}`,
        wikiTitle: String(title),
      },
    }) as never);

    const opening = await openStandardBooster('materialize-source-index');

    expect(opening.cards).toHaveLength(STANDARD_BOOSTER_CARD_COUNT);
    expect(mockedSourceArticle).toHaveBeenCalledTimes(STANDARD_BOOSTER_CARD_COUNT);
    expect(mockedResolveCard).toHaveBeenCalledTimes(STANDARD_BOOSTER_CARD_COUNT);
    expect(opening.cards.every((card) => card.wikiTitle.startsWith('Indexed '))).toBe(true);
    expect(mockedPool).not.toHaveBeenCalled();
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
});
