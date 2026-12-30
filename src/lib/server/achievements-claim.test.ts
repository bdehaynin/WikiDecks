/**
 * lib/server/achievements-claim.test.ts
 * ---------------------------------------------------------------------------
 * Database side of achievements with Prisma mocked: goals are recorded as
 * soon as they are reached, and a claim pays only when it is the one that
 * stamps `claimedAt`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const tx = vi.hoisted(() => ({
  achievement: { upsert: vi.fn(), findMany: vi.fn() },
  userAchievement: { createMany: vi.fn(), updateMany: vi.fn() },
  user: { update: vi.fn() },
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    $queryRaw: vi.fn(),
    trade: { count: vi.fn() },
    auction: { count: vi.fn(), findMany: vi.fn() },
    userAchievement: { findMany: vi.fn() },
    $transaction: vi.fn((run: (client: typeof tx) => unknown) => run(tx)),
  },
}));
vi.mock('./battle-record', () => ({
  collectBattleRecord: vi.fn().mockResolvedValue({ wins: 0, recent: [] }),
}));

import { prisma } from '@/lib/prisma';
import { claimAchievement, claimAllAchievements, getAchievementProgress } from './achievements';

const db = prisma as unknown as {
  user: { findUnique: ReturnType<typeof vi.fn> };
  $queryRaw: ReturnType<typeof vi.fn>;
  trade: { count: ReturnType<typeof vi.fn> };
  auction: { count: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn> };
  userAchievement: { findMany: ReturnType<typeof vi.fn> };
};

function player(input: {
  coins?: number;
  cards?: number;
  rows?: { code: string; claimed: boolean }[];
}) {
  db.user.findUnique.mockResolvedValue({ coins: input.coins ?? 0 });
  db.$queryRaw
    .mockResolvedValueOnce([
      { total: input.cards ?? 0, favorites: 0, maxAtk: 0, maxDef: 0, hasDuplicate: false },
    ])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([]);
  db.userAchievement.findMany.mockResolvedValue(
    (input.rows ?? []).map((row) => ({
      claimedAt: row.claimed ? new Date() : null,
      achievement: { code: row.code },
    })),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  db.trade.count.mockResolvedValue(0);
  db.auction.count.mockResolvedValue(0);
  db.auction.findMany.mockResolvedValue([]);
  tx.achievement.findMany.mockResolvedValue([]);
  tx.achievement.upsert.mockImplementation(({ where }: { where: { code: string } }) => ({
    id: `id-${where.code}`,
  }));
  tx.user.update.mockResolvedValue({ coins: 500 });
});

describe('recording reached goals', () => {
  it('writes an unclaimed row for each goal reached without one', async () => {
    player({ cards: 60 });
    tx.userAchievement.createMany.mockResolvedValue({ count: 1 });
    const result = await getAchievementProgress('me');
    expect(result?.entries.find((entry) => entry.code === 'COLLECT_50')).toMatchObject({
      unlocked: true,
      claimed: false,
    });
    expect(tx.userAchievement.createMany).toHaveBeenCalledWith({
      data: [{ userId: 'me', achievementId: 'id-COLLECT_50' }],
      skipDuplicates: true,
    });
  });

  it('writes nothing when every reached goal already has its row', async () => {
    player({ cards: 60, rows: [{ code: 'COLLECT_50', claimed: true }] });
    await getAchievementProgress('me');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('claiming', () => {
  it('pays a goal reached earlier even after the number dropped', async () => {
    player({ coins: 10, rows: [{ code: 'WEALTH_3000', claimed: false }] });
    tx.userAchievement.createMany.mockResolvedValue({ count: 0 });
    tx.userAchievement.updateMany.mockResolvedValue({ count: 1 });
    const result = await claimAchievement('me', 'WEALTH_3000');
    expect(result).toEqual({ kind: 'ok', code: 'WEALTH_3000', rewardWB: 150, coins: 500 });
    expect(tx.userAchievement.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'me', achievementId: 'id-WEALTH_3000', claimedAt: null },
      }),
    );
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { coins: { increment: 150 }, coinReason: expect.stringMatching(/^achievement/) },
      }),
    );
  });

  it('pays nothing when another claim stamped it first', async () => {
    player({ rows: [{ code: 'GUILD_MEMBER', claimed: false }] });
    tx.userAchievement.createMany.mockResolvedValue({ count: 0 });
    tx.userAchievement.updateMany.mockResolvedValue({ count: 0 });
    expect(await claimAchievement('me', 'GUILD_MEMBER')).toEqual({ kind: 'already_claimed' });
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('refuses a goal not reached yet', async () => {
    player({ cards: 10 });
    expect(await claimAchievement('me', 'COLLECT_50')).toEqual({ kind: 'not_earned' });
  });

  it('collects every ready reward at once, new rows written already claimed', async () => {
    player({ cards: 120, rows: [{ code: 'GUILD_MEMBER', claimed: false }] });
    tx.userAchievement.createMany.mockResolvedValue({ count: 1 });
    tx.userAchievement.updateMany.mockResolvedValue({ count: 1 });
    const result = await claimAllAchievements('me');
    expect(result).toMatchObject({ kind: 'ok', totalWB: 25 + 50 + 25 });
    if (result.kind !== 'ok') return;
    expect(result.claimed.sort()).toEqual(['COLLECT_100', 'COLLECT_50', 'GUILD_MEMBER']);
    const firstWrite = tx.userAchievement.createMany.mock.calls[0]![0];
    expect(firstWrite.data[0].claimedAt).toBeInstanceOf(Date);
  });
});
