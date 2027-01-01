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

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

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
  // `pool` stands for the cards one reward draw attempt can see: the
  // attempt reads it once (a count or the slot lookup), and the row lookups
  // that follow read the same rows. `$queryRaw` (the tagged slot sample)
  // returns no rows here, so tagged draws reach the counted fallback.
  const pool = vi.fn(async (): Promise<Array<{ id: string }>> => []);
  let seen: Array<{ id: string }> = [];
  const look = async () => (seen = (await pool()) ?? []);
  const inputs = vi.fn(async (): Promise<unknown[]> => []);
  const owned = vi.fn(async (): Promise<Array<{ cardId: string }>> => []);
  const tx = {
    $queryRaw: vi.fn(),
    user: { findUnique: vi.fn(async () => ({ showcaseCards: [] })) },
    userCard: {
      // The copies being traded in, or (by `cardId`) the ones already owned.
      findMany: vi.fn(async ({ where }: { where: { cardId?: unknown } }) =>
        where.cardId ? owned() : inputs(),
      ),
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
    auction: { findFirst: vi.fn() },
    tradeCard: { findFirst: vi.fn() },
    card: {
      count: vi.fn(async () => (await look()).length),
      findFirst: vi.fn(async () => (seen[0] ? { id: seen[0].id } : null)),
      findMany: vi.fn(async () => seen),
    },
    packDrawCounter: { findUnique: vi.fn(async () => ({ nextSlot: 1000 })) },
    packDrawSlot: {
      findMany: vi.fn(async ({ where }: { where: { slot: { in: number[] } } }) =>
        (await look())[0] ? where.slot.in.map((slot) => ({ slot, cardId: seen[0]!.id })) : [],
      ),
    },
  };
  return {
    prisma: {
      ...tx,
      pool,
      inputs,
      owned,
      $transaction: (callback: (tx: unknown) => unknown) => callback(tx),
    },
  };
});

import { prisma } from '@/lib/prisma';

const mockedCopies = (prisma as unknown as { inputs: Mock<() => Promise<unknown[]>> }).inputs;
const mockedOwned = (prisma as unknown as { owned: Mock<() => Promise<Array<{ cardId: string }>>> })
  .owned;
const mockedDelete = vi.mocked(prisma.userCard.deleteMany);
const mockedGrant = vi.mocked(prisma.userCard.createMany);
const mockedAuction = vi.mocked(prisma.auction.findFirst);
const mockedTradeCard = vi.mocked(prisma.tradeCard.findFirst);
const mockedPool = (prisma as unknown as { pool: Mock<() => Promise<Array<{ id: string }>>> }).pool;

function copies(ids: string[], rarity: RarityTier) {
  return ids.map((id) => ({
    id,
    userId: 'u-1',
    inAuction: false,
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
  mockedGrant.mockResolvedValue({ count: 1 } as never);
}

function idList(count: number, prefix = 'id'): string[] {
  return Array.from({ length: count }, (_, index) => `${prefix}-${index}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedDelete.mockReset();
  mockedGrant.mockReset();
  mockedPool.mockReset();
  vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
  mockedAuction.mockResolvedValue(null);
  mockedTradeCard.mockResolvedValue(null);
});

afterEach(() => vi.restoreAllMocks());

/** Model commit/rollback at the database boundary, including already minted rewards. */
function rollbackLedger(ids: string[]) {
  let stored = [...ids];
  let rewards = 0;
  mockedDelete.mockImplementation((async () => {
    stored = [];
    return { count: ids.length };
  }) as never);
  mockedGrant.mockImplementation((async ({ data }: { data: unknown[] }) => {
    rewards += data.length;
    return { count: data.length };
  }) as never);
  vi.spyOn(prisma, '$transaction').mockImplementation((async (
    run: (tx: unknown) => Promise<unknown>,
  ) => {
    const before = [...stored];
    const beforeRewards = rewards;
    try {
      return await run(prisma);
    } catch (error) {
      stored = before;
      rewards = beforeRewards;
      throw error;
    }
  }) as never);
  return { copies: () => stored, rewards: () => rewards };
}

describe('crafting pool exhaustion atomicity', () => {
  it('preserves all inputs when a single craft has no reward pool', async () => {
    const ids = idList(4);
    mockGuard(ids, 'COMMON');
    mockedPool.mockResolvedValue([]);
    const ledger = rollbackLedger(ids);
    expect(await tradeUp('u-1', ids)).toEqual({ kind: 'exhausted' });
    expect(ledger.copies()).toEqual(ids);
    expect(ledger.rewards()).toBe(0);
  });

  it('marks a reward as new only when the player had no copy of it', async () => {
    const ids = idList(4);
    mockGuard(ids, 'COMMON');
    mockPool('PC');
    expect(await tradeUp('u-1', ids)).toMatchObject({ reward: { newToCollection: true } });
    mockGuard(ids, 'COMMON');
    mockedOwned.mockResolvedValueOnce([{ cardId: 'reward-1' }]);
    expect(await tradeUp('u-1', ids)).toMatchObject({ reward: { newToCollection: false } });
  });

  it('rolls back inputs and earlier rewards when a later bulk craft exhausts its pool', async () => {
    const ids = idList(8);
    mockGuard(ids, 'COMMON');
    mockPool('PC');
    const firstPool = await mockedPool();
    mockedPool.mockReset();
    mockedPool.mockResolvedValueOnce(firstPool).mockResolvedValue([]);
    const ledger = rollbackLedger(ids);
    expect(await tradeUpBulk('u-1', ids)).toEqual({ kind: 'exhausted' });
    expect(ledger.copies()).toEqual(ids);
    expect(ledger.rewards()).toBe(0);
  });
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
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ id: 'battle' }]);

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

  it('reports exhausted without granting a reward when the target pool is empty', async () => {
    const ids = idList(4);
    mockGuard(ids, 'COMMON');
    mockedPool.mockResolvedValue([]);
    const result = await tradeUp('u-1', ids);
    expect(result).toEqual({ kind: 'exhausted' });
    expect(mockedGrant).not.toHaveBeenCalled();
  });
});

describe('tradeUpBulk tier batches', () => {
  it('crafts exact multiples of the tier price in one transaction', async () => {
    const ids = idList(20, 'rare');
    mockGuard(ids, 'RARE');
    mockPool();
    const result = await tradeUpBulk('u-1', ids);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.crafts).toHaveLength(2);
    expect(result.consumedCount).toBe(20);
    expect(mockedDelete).toHaveBeenCalledWith({ where: { id: { in: ids } } });
  });

  it('reads and grants a whole batch together, and calls a repeated card new once', async () => {
    const ids = idList(40, 'common');
    mockedCopies.mockResolvedValue(
      copies(ids, 'COMMON').map((copy, index) => ({
        ...copy,
        card: { rarity: 'COMMON', categories: [`Topic ${index}`] },
      })),
    );
    mockPool('PC');
    const result = await tradeUpBulk('u-1', ids);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.crafts.map((craft) => craft.reward.newToCollection)).toEqual([
      true,
      ...Array(9).fill(false),
    ]);
    expect(vi.mocked(prisma.packDrawCounter.findUnique)).toHaveBeenCalledOnce();
    expect(vi.mocked(prisma.packDrawSlot.findMany)).toHaveBeenCalledOnce();
    expect(vi.mocked(prisma.card.findMany)).toHaveBeenCalledOnce();
    expect(mockedOwned).toHaveBeenCalledOnce();
    expect(mockedGrant).toHaveBeenCalledOnce();
    expect(mockedGrant.mock.calls[0]![0]!.data).toHaveLength(10);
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

  it('reports exhausted for the whole batch when the pool comes up empty', async () => {
    const ids = idList(20, 'rare');
    mockGuard(ids, 'RARE');
    mockedPool.mockResolvedValue([]);
    // The real bug this guards: once any group in a multi-group batch comes
    // up empty, the whole call must report `exhausted` rather than a
    // partial `ok` - a mid-batch failure must throw so Prisma rolls back
    // every delete, including groups that already minted a reward earlier
    // in the same batch.
    const result = await tradeUpBulk('u-1', ids);
    expect(result).toEqual({ kind: 'exhausted' });
  });
});

describe('favorites', () => {
  it('refuses a favorite, alone or in a batch, with nothing consumed', async () => {
    const ids = idList(4);
    mockedCopies.mockResolvedValue(
      copies(ids, 'COMMON').map((row, i) => ({ ...row, isFavorite: i === 2 })) as never,
    );
    const refused = { kind: 'locked', reason: 'FAVORITE' };
    expect(await tradeUp('u-1', ids)).toEqual(refused);
    expect(await tradeUpBulk('u-1', ids)).toEqual(refused);
    expect(mockedDelete).not.toHaveBeenCalled();
  });
});

describe('reward draw', () => {
  it('draws a shared-tag reward through the indexed category keys, one row at a time', async () => {
    const ids = idList(4);
    mockGuard(ids, 'COMMON');
    mockPool('PC');
    expect((await tradeUp('u-1', ids)).kind).toBe('ok');
    expect(vi.mocked(prisma.card.count)).toHaveBeenCalledWith({
      where: { rarity: 'PC', categoryKeys: { has: 'science' }, categories: { has: 'Science' } },
    });
    expect(vi.mocked(prisma.card.findFirst).mock.calls[0]![0]).toMatchObject({
      select: { id: true },
    });
    expect(vi.mocked(prisma.card.findMany)).toHaveBeenCalledTimes(1);
  });

  it('draws an untagged reward from the pack-draw slots without counting the tier', async () => {
    const ids = idList(4);
    mockedCopies.mockResolvedValue(
      ids.map((id, index) => ({
        id,
        userId: 'u-1',
        inAuction: false,
        card: { rarity: 'COMMON', categories: [`Topic ${index}`] },
      })) as never,
    );
    mockPool('PC');
    expect((await tradeUp('u-1', ids)).kind).toBe('ok');
    expect(vi.mocked(prisma.packDrawCounter.findUnique)).toHaveBeenCalledWith({
      where: { rarity: 'PC' },
      select: { nextSlot: true },
    });
    const where = vi.mocked(prisma.packDrawSlot.findMany).mock.calls[0]![0]!.where as {
      rarity: string;
      slot: { in: number[] };
    };
    expect(where.rarity).toBe('PC');
    expect(where.slot.in).toHaveLength(1);
    expect(where.slot.in[0]).toBeGreaterThanOrEqual(0);
    expect(where.slot.in[0]).toBeLessThan(1000);
    expect(vi.mocked(prisma.card.count)).not.toHaveBeenCalled();
  });

  it('falls back to the whole tier when no card carries the shared tag', async () => {
    const ids = idList(4);
    mockGuard(ids, 'COMMON');
    mockPool('PC');
    const rows = await mockedPool();
    mockedPool.mockReset();
    mockedPool.mockResolvedValueOnce([]).mockResolvedValue(rows);
    const result = await tradeUp('u-1', ids);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') expect(result.inheritedTag).toBeNull();
  });
});

describe('reward steering', () => {
  it('ignores maintenance categories every article shares', async () => {
    const ids = idList(4);
    mockedCopies.mockResolvedValue(
      ids.map((id) => ({
        id,
        userId: 'u-1',
        inAuction: false,
        card: {
          rarity: 'COMMON',
          categories: ['Articles with short description', 'Living people'],
        },
      })) as never,
    );
    mockPool('PC');
    const result = await tradeUp('u-1', ids);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') expect(result.inheritedTag).toBeNull();
    expect(vi.mocked(prisma.card.count)).not.toHaveBeenCalled();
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
