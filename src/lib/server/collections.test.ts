import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { claimCategoryReward } from './collections';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: vi.fn() } }));
const tx = {
  card: { groupBy: vi.fn(), count: vi.fn() },
  userCard: { count: vi.fn() },
  categoryRewardClaim: { findUnique: vi.fn(), create: vi.fn() },
  user: { update: vi.fn() },
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.$transaction).mockImplementation(
    async (fn: unknown) => (fn as (client: unknown) => unknown)(tx) as never,
  );
  tx.card.groupBy.mockResolvedValue([
    { rarity: 'COMMON', _count: { _all: 1 } },
    { rarity: 'RARE', _count: { _all: 1 } },
  ]);
  tx.categoryRewardClaim.findUnique.mockResolvedValue(null);
  tx.user.update.mockResolvedValue({ coins: 50 });
});
describe('set reward ownership', () => {
  it('does not let duplicate copies replace a missing article', async () => {
    tx.userCard.count.mockResolvedValue(200);
    tx.card.count.mockResolvedValue(1);
    expect(await claimCategoryReward('owner', 'Science')).toEqual({
      kind: 'incomplete',
      owned: 1,
      total: 2,
    });
    expect(tx.card.count).toHaveBeenCalledWith({
      where: { primaryCategory: 'Science', owners: { some: { userId: 'owner' } } },
    });
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('credits a set only when each distinct member article is owned', async () => {
    tx.card.count.mockResolvedValue(2);
    expect(await claimCategoryReward('owner', 'Science')).toMatchObject({ kind: 'ok', reward: 50 });
    expect(tx.categoryRewardClaim.create).toHaveBeenCalledOnce();
  });
  it('calculates a large set reward from grouped counts, not the number of rarity groups', async () => {
    tx.card.groupBy.mockResolvedValue([
      { rarity: 'COMMON', _count: { _all: 9000 } },
      { rarity: 'LEGENDARY', _count: { _all: 1000 } },
    ]);
    tx.card.count.mockResolvedValue(10000);
    expect(await claimCategoryReward('owner', 'Science')).toMatchObject({
      kind: 'ok',
      reward: 300000,
    });
    expect(tx.categoryRewardClaim.create).toHaveBeenCalledWith({
      data: { userId: 'owner', category: 'Science', reward: 300000 },
    });
  });
  it('does not issue a reward for an empty category', async () => {
    tx.card.groupBy.mockResolvedValue([]);
    expect(await claimCategoryReward('owner', 'Unknown')).toEqual({ kind: 'not_found' });
    expect(tx.user.update).not.toHaveBeenCalled();
  });
});
