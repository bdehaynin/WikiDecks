/**
 * lib/server/crafting.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for trade-up validation and the tier ladder.
 *
 * The transaction body needs a live database, so what this pins is the
 * shippable contract around it: input shape validation, the per-tier price
 * table and successor map (Legendary ceiling included), the wrong-count
 * guard per tier, and exact consumption on the happy path (mocked
 * transaction). Inheritance helpers live in `lib/cards/variants.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  nextCraftTier,
  tradeUp,
  tradeUpBulk,
  tradeUpInputCount,
  TRADE_UP_INPUT_COUNTS,
  TRADE_UP_SUCCESSORS,
  validateBulkTradeUpInput,
  validateTradeUpInput,
} from './crafting';
import type { RarityTier } from '@/lib/scoring';
import { TRADE_UP_PANEL } from '@/components/trade-up-panel';

vi.mock('@/lib/prisma', () => {
  const tx = {
    $queryRaw: vi.fn(),
    tacticalDuel: { findFirst: vi.fn() },
    roomMember: { findFirst: vi.fn() },
    userCard: { findMany: vi.fn(), deleteMany: vi.fn(), create: vi.fn() },
    auction: { findFirst: vi.fn() },
    tradeCard: { findFirst: vi.fn() },
    card: { findMany: vi.fn() },
  };
  return { prisma: { ...tx, $transaction: (callback: (tx: unknown) => unknown) => callback(tx) } };
});

vi.mock('./catalogue-source-index', () => ({
  getActiveSourceIndex: vi.fn(),
  sampleSourceIndexArticle: vi.fn(),
}));
vi.mock('./wiki-card-resolver', () => ({ getOrCreateWikiCard: vi.fn() }));
import { getActiveSourceIndex, sampleSourceIndexArticle } from './catalogue-source-index';
import { getOrCreateWikiCard } from './wiki-card-resolver';
import { prisma } from '@/lib/prisma';

const mockedCopies = vi.mocked(prisma.userCard.findMany);
const mockedDelete = vi.mocked(prisma.userCard.deleteMany);
const mockedGrant = vi.mocked(prisma.userCard.create);
const mockedAuction = vi.mocked(prisma.auction.findFirst);
const mockedTradeCard = vi.mocked(prisma.tradeCard.findFirst);
const mockedPool = vi.mocked(prisma.card.findMany);

function copies(ids: string[], rarity: RarityTier) {
  return ids.map((id) => ({
    id,
    userId: 'u-1',
    inAuction: false,
    isFavorite: false,
    card: { rarity, categories: ['Science'] },
  }));
}

function mockGuard(ids: string[], rarity: RarityTier) {
  mockedCopies.mockResolvedValue(copies(ids, rarity) as never);
  mockedAuction.mockResolvedValue(null);
  mockedTradeCard.mockResolvedValue(null);
}

function mockPool(rarity: RarityTier = 'RARE') {
  mockedPool.mockResolvedValue([
    {
      id: 'reward-1',
      wikiTitle: 'Reward Article',
      displayTitle: 'Reward Article',
      snippet: 'Minted by crafting.',
      imageUrl: null,
      customImageUrl: null,
      pageUrl: null,
      rarity,
      atk: 80,
      def: 127,
      pageviews: 12_400,
      categories: ['Science'],
    },
  ] as never);
  mockedGrant.mockResolvedValue({ id: 'copy-new' } as never);
}

function idList(count: number, prefix = 'id'): string[] {
  return Array.from({ length: count }, (_, index) => `${prefix}-${index}`);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getActiveSourceIndex).mockResolvedValue(null);
  mockedDelete.mockImplementation(((args: { where: { id: { in: string[] } } }) =>
    Promise.resolve({
      count: args.where.id.in.length,
    })) as never);
  vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
  vi.mocked(prisma.tacticalDuel.findFirst).mockResolvedValue(null);
  vi.mocked(prisma.roomMember.findFirst).mockResolvedValue(null);
  mockedAuction.mockResolvedValue(null);
  mockedTradeCard.mockResolvedValue(null);
});

describe('TRADE_UP_INPUT_COUNTS', () => {
  it('scales the price by tier: 4/6/10/15/25 to Legendary', () => {
    expect({ ...TRADE_UP_INPUT_COUNTS }).toEqual({
      COMMON: 4,
      PC: 6,
      RARE: 10,
      SUPER_RARE: 15,
      ULTRA_RARE: 25,
      LEGENDARY: null,
    });
    expect(tradeUpInputCount('COMMON')).toBe(4);
    expect(tradeUpInputCount('PC')).toBe(6);
    expect(tradeUpInputCount('RARE')).toBe(10);
    expect(tradeUpInputCount('SUPER_RARE')).toBe(15);
    expect(tradeUpInputCount('ULTRA_RARE')).toBe(25);
    expect(tradeUpInputCount('LEGENDARY')).toBeNull();
  });

  it('matches the client panel mirror (drift fails closed at the route)', () => {
    expect(TRADE_UP_PANEL.counts).toEqual(
      Object.fromEntries(
        Object.entries(TRADE_UP_INPUT_COUNTS).filter(([, count]) => count !== null),
      ),
    );
    expect(TRADE_UP_PANEL.successors).toEqual(
      Object.fromEntries(Object.entries(TRADE_UP_SUCCESSORS).filter(([, next]) => next !== null)),
    );
  });
});

describe('validateBulkTradeUpInput', () => {
  const ten = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];

  it('accepts any non-empty set of distinct ids (counts are tier-checked later)', () => {
    expect(validateBulkTradeUpInput(['a', 'b', 'c', 'd', 'e'])).toEqual({
      ok: true,
      ids: ['a', 'b', 'c', 'd', 'e'],
    });
    expect(validateBulkTradeUpInput(ten)).toEqual({ ok: true, ids: ten });
    expect(validateBulkTradeUpInput(['a', 'b', 'c'])).toEqual({
      ok: true,
      ids: ['a', 'b', 'c'],
    });
  });

  it('rejects missing and empty recipes', () => {
    expect(validateBulkTradeUpInput(undefined)).toEqual({ ok: false, reason: 'IDS_REQUIRED' });
    expect(validateBulkTradeUpInput([])).toEqual({ ok: false, reason: 'IDS_REQUIRED' });
    expect(validateBulkTradeUpInput(['  '])).toEqual({ ok: false, reason: 'EMPTY' });
  });

  it('rejects reused copies', () => {
    expect(validateBulkTradeUpInput(['a', 'b', 'c', 'd', 'a'])).toEqual({
      ok: false,
      reason: 'DUPLICATE_IDS',
    });
  });
});

describe('nextCraftTier', () => {
  it('climbs the full ladder one rung per tier', () => {
    expect(nextCraftTier('COMMON')).toBe('PC');
    expect(nextCraftTier('PC')).toBe('RARE');
    expect(nextCraftTier('RARE')).toBe('SUPER_RARE');
    expect(nextCraftTier('SUPER_RARE')).toBe('ULTRA_RARE');
    expect(nextCraftTier('ULTRA_RARE')).toBe('LEGENDARY');
  });

  it('stops at the ceiling', () => {
    expect(nextCraftTier('LEGENDARY')).toBeNull();
  });
});

describe('tradeUp ceiling guard', () => {
  it('refuses Legendary inputs before deleting anything', async () => {
    const ids = idList(5);
    mockGuard(ids, 'LEGENDARY');
    const result = await tradeUp('u-1', ids);
    expect(result).toEqual({ kind: 'no_higher_tier' });
    expect(mockedDelete).not.toHaveBeenCalled();
  });
});

describe('tradeUp wrong-count guard', () => {
  it.each([
    ['COMMON', 4],
    ['PC', 6],
    ['RARE', 10],
    ['SUPER_RARE', 15],
    ['ULTRA_RARE', 25],
  ] as Array<[RarityTier, number]>)(
    'rejects %s batches that miss the %i-copy price without consuming',
    async (rarity, expected) => {
      const ids = idList(expected - 1);
      mockGuard(ids, rarity);
      const result = await tradeUp('u-1', ids);
      expect(result).toEqual({ kind: 'wrong_count', expected, actual: expected - 1 });
      expect(mockedDelete).not.toHaveBeenCalled();
    },
  );

  it('rejects over-count single crafts (bulk owns multiples)', async () => {
    const ids = idList(8, 'common');
    mockGuard(ids, 'COMMON');
    const result = await tradeUp('u-1', ids);
    expect(result).toEqual({ kind: 'wrong_count', expected: 4, actual: 8 });
    expect(mockedDelete).not.toHaveBeenCalled();
  });
});

describe('tradeUp consumption per tier', () => {
  it('does not consume copies that are fielded in an active battle', async () => {
    const ids = idList(4);
    mockGuard(ids, 'COMMON');
    vi.mocked(prisma.tacticalDuel.findFirst).mockResolvedValue({ id: 'duel' } as never);

    expect(await tradeUp('u-1', ids)).toEqual({
      kind: 'locked',
      reason: 'IN_BATTLE',
    });
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it.each([
    ['COMMON', 4, 'PC'],
    ['PC', 6, 'RARE'],
    ['RARE', 10, 'SUPER_RARE'],
    ['SUPER_RARE', 15, 'ULTRA_RARE'],
    ['ULTRA_RARE', 25, 'LEGENDARY'],
  ] as Array<[RarityTier, number, RarityTier]>)(
    'crafts %s ×%i into %s, deleting exactly the inputs',
    async (rarity, count, reward) => {
      const ids = idList(count);
      mockGuard(ids, rarity);
      mockPool(reward);
      const result = await tradeUp('u-1', ids);
      expect(result.kind).toBe('ok');
      if (result.kind !== 'ok') return;
      expect(result.consumedCount).toBe(count);
      expect(result.reward.rarity).toBe(reward);
      expect(mockedDelete).toHaveBeenCalledWith({ where: { id: { in: ids } } });
      expect(mockedGrant).toHaveBeenCalledOnce();
    },
  );
});

describe('tradeUpBulk tier batches', () => {
  it('crafts exact multiples of the tier price in one transaction', async () => {
    const ids = idList(20, 'rare');
    mockGuard(ids, 'RARE');
    mockPool('SUPER_RARE');
    const result = await tradeUpBulk('u-1', ids);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.crafts).toHaveLength(2);
    expect(result.consumedCount).toBe(20);
    expect(mockedDelete).toHaveBeenCalledWith({ where: { id: { in: ids } } });
  });

  it('rejects batches that are not a multiple of the tier price', async () => {
    const ids = idList(7, 'common');
    mockGuard(ids, 'COMMON');
    const result = await tradeUpBulk('u-1', ids);
    expect(result).toEqual({ kind: 'wrong_count', expected: 4, actual: 7 });
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it('rejects mixed-tier batches with nothing consumed', async () => {
    const rare = idList(10, 'rare');
    const common = idList(5, 'common');
    mockedCopies.mockResolvedValue([...copies(rare, 'RARE'), ...copies(common, 'COMMON')] as never);
    const result = await tradeUpBulk('u-1', [...rare, ...common]);
    expect(result).toEqual({ kind: 'mixed_rarity' });
    expect(mockedDelete).not.toHaveBeenCalled();
  });
});

describe('validateTradeUpInput', () => {
  it('accepts any non-empty set of distinct ids (counts are tier-checked later)', () => {
    const five = ['a', 'b', 'c', 'd', 'e'];
    expect(validateTradeUpInput(five)).toEqual({ ok: true, ids: five });
    const twenty = idList(20);
    expect(validateTradeUpInput(twenty)).toEqual({ ok: true, ids: twenty });
  });

  it('rejects missing and malformed bodies', () => {
    expect(validateTradeUpInput(undefined)).toEqual({ ok: false, reason: 'IDS_REQUIRED' });
    expect(validateTradeUpInput('nope')).toEqual({ ok: false, reason: 'IDS_REQUIRED' });
    expect(validateTradeUpInput([])).toEqual({ ok: false, reason: 'IDS_REQUIRED' });
    expect(validateTradeUpInput(['  '])).toEqual({ ok: false, reason: 'IDS_REQUIRED' });
  });

  it('rejects reused copies', () => {
    expect(validateTradeUpInput(['a', 'b', 'c', 'd', 'a'])).toEqual({
      ok: false,
      reason: 'DUPLICATE_IDS',
    });
  });
});

describe('indexed trade-up and safe exchanges', () => {
  const ids = idList(4);
  function indexed() {
    vi.mocked(getActiveSourceIndex).mockResolvedValue({
      id: 'snapshot',
      counts: { PC: 1261004 },
    } as never);
    vi.mocked(sampleSourceIndexArticle).mockResolvedValue({
      pageId: 999999,
      wikiTitle: 'Distant indexed article',
      views: 200,
      articleBytes: 10000,
    });
    vi.mocked(getOrCreateWikiCard).mockResolvedValue({
      kind: 'ok',
      created: true,
      card: {
        id: 'indexed-card',
        wikiTitle: 'Distant indexed article',
        displayTitle: 'Distant indexed article',
        snippet: '',
        extract: '',
        imageUrl: null,
        pageUrl: '',
        rarity: 'PC',
        rarityLabel: 'Uncommon',
        raritySlug: 'uncommon',
        atk: 200,
        def: 400,
        power: 600,
        pageviews: 200,
        categories: [],
        isSensitive: false,
      },
    });
  }
  it('uses the full next-rarity index, never a stored or shared-category shortlist', async () => {
    mockGuard(ids, 'COMMON');
    indexed();
    const result = await tradeUp('u-1', ids);
    expect(result).toMatchObject({
      kind: 'ok',
      inheritedTag: null,
      reward: { id: 'indexed-card', rarity: 'PC' },
    });
    expect(sampleSourceIndexArticle).toHaveBeenCalledWith('PC');
    expect(getOrCreateWikiCard).toHaveBeenCalledWith('Distant indexed article');
    expect(mockedPool).not.toHaveBeenCalled();
  });
  it('does not narrow a legacy draw by maintenance categories', async () => {
    mockGuard(ids, 'COMMON');
    mockPool('PC');
    await tradeUp('u-1', ids);
    expect(mockedPool).toHaveBeenCalledWith(expect.objectContaining({ where: { rarity: 'PC' } }));
  });
  it('does not delete or grant anything if a reward cannot load', async () => {
    mockGuard(ids, 'COMMON');
    indexed();
    vi.mocked(getOrCreateWikiCard).mockRejectedValue(new Error('Wikimedia unavailable'));
    expect(await tradeUp('u-1', ids)).toEqual({ kind: 'exhausted' });
    expect(mockedPool).not.toHaveBeenCalled();
    expect(mockedDelete).not.toHaveBeenCalled();
    expect(mockedGrant).not.toHaveBeenCalled();
  });
  it('does not consume a bulk batch when the second reward fails', async () => {
    const batch = idList(8);
    mockGuard(batch, 'COMMON');
    indexed();
    vi.mocked(getOrCreateWikiCard)
      .mockResolvedValueOnce({
        kind: 'ok',
        card: {
          id: 'first',
          wikiTitle: 'Distant indexed article',
          rarity: 'PC',
          atk: 1,
          def: 1,
          categories: [],
        },
      } as never)
      .mockRejectedValueOnce(new Error('throttled'));
    expect(await tradeUpBulk('u-1', batch)).toEqual({ kind: 'exhausted' });
    expect(mockedDelete).not.toHaveBeenCalled();
    expect(mockedGrant).not.toHaveBeenCalled();
  });
  it('rechecks inventory after network preparation, refusing stale or already consumed copies', async () => {
    mockGuard(ids, 'COMMON');
    indexed();
    mockedCopies.mockResolvedValueOnce(copies(ids, 'COMMON') as never).mockResolvedValueOnce([]);
    expect(await tradeUp('u-1', ids)).toEqual({ kind: 'not_found' });
    expect(mockedDelete).not.toHaveBeenCalled();
  });
  it('protects favorites, including a card favorited while the reward loads', async () => {
    mockGuard(ids, 'COMMON');
    indexed();
    mockedCopies
      .mockResolvedValueOnce(copies(ids, 'COMMON') as never)
      .mockResolvedValueOnce([
        ...copies(ids.slice(1), 'COMMON'),
        { ...copies(ids.slice(0, 1), 'COMMON')[0], isFavorite: true },
      ] as never);
    expect(await tradeUp('u-1', ids)).toEqual({ kind: 'locked', reason: 'FAVORITE' });
    expect(mockedDelete).not.toHaveBeenCalled();
  });
  it('throws inside the transaction on a partial deletion so it cannot commit', async () => {
    mockGuard(ids, 'COMMON');
    mockPool('PC');
    mockedDelete.mockResolvedValue({ count: 3 });
    await expect(tradeUp('u-1', ids)).rejects.toThrow('input changed');
    expect(mockedGrant).not.toHaveBeenCalled();
  });
  it('propagates a grant failure out of the transaction to roll back deletion', async () => {
    mockGuard(ids, 'COMMON');
    mockPool('PC');
    mockedGrant.mockRejectedValue(new Error('grant failed'));
    await expect(tradeUp('u-1', ids)).rejects.toThrow('grant failed');
  });
  it('rejects an oversized bulk batch before preparing or consuming rewards', async () => {
    const batch = idList(24);
    mockGuard(batch, 'COMMON');
    expect(await tradeUpBulk('u-1', batch)).toEqual({ kind: 'too_large', maxCrafts: 5 });
    expect(mockedPool).not.toHaveBeenCalled();
    expect(mockedDelete).not.toHaveBeenCalled();
  });
  it('rejects a partly malformed recipe instead of silently removing invalid IDs', () => {
    expect(validateTradeUpInput(['a', null, 'b'])).toEqual({ ok: false, reason: 'IDS_REQUIRED' });
    expect(validateBulkTradeUpInput(['a', '', 'b'])).toEqual({ ok: false, reason: 'EMPTY' });
  });
});
