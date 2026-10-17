import { beforeEach, describe, expect, it, vi } from 'vitest';

const tx = vi.hoisted(() => ({
  guildSeason: { findUnique: vi.fn(), create: vi.fn() },
  $queryRaw: vi.fn(),
  user: { updateMany: vi.fn() },
  playerWeeklyResult: { createMany: vi.fn() },
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $transaction: async (run: (client: typeof tx) => unknown) => run(tx),
  },
}));
vi.mock('../avatar', () => ({ avatarCardSelect: {}, toAvatarCardView: () => null }));

import { settlePlayerWeek } from './player-weekly';

// Monday 2026-10-19 00:05 UTC: the week that just ended started 2026-10-12.
const NOW = Date.UTC(2026, 9, 19, 0, 5);

beforeEach(() => {
  vi.clearAllMocks();
  tx.guildSeason.findUnique.mockResolvedValue(null);
});

describe('settlePlayerWeek', () => {
  it('pays podium, top-10% and participation rewards and stores every result', async () => {
    const scores = [5000, 4000, 3000, 2000, 1000, 800, 700, 600, 500, 400, 300, 200];
    tx.$queryRaw.mockResolvedValue(
      scores.map((score, index) => ({ userId: `u${index + 1}`, score, rank: index + 1 })),
    );
    const result = await settlePlayerWeek(NOW);
    expect(result).toMatchObject({ alreadySettled: false, week: '2026-10-12', participants: 12 });

    const paid = new Map(
      tx.user.updateMany.mock.calls.map(([args]) => [
        args.data.coins.increment as number,
        args.where.id.in as string[],
      ]),
    );
    expect(paid.get(500)).toEqual(['u1']);
    expect(paid.get(300)).toEqual(['u2']);
    expect(paid.get(200)).toEqual(['u3']);
    // 12 players: the top 10% cut-off is rank 3 (the podium floor), so ranks 4..11 are participants
    expect(paid.get(50)).toEqual(['u4', 'u5', 'u6', 'u7', 'u8', 'u9', 'u10', 'u11']);
    // u12 scored 200, below the 250 minimum: stored with 0 coins, never paid
    const stored = tx.playerWeeklyResult.createMany.mock.calls[0]![0].data;
    expect(stored).toHaveLength(12);
    expect(stored.find((row: { userId: string }) => row.userId === 'u12').coins).toBe(0);
    expect(stored[0]).toMatchObject({ userId: 'u1', weekKey: '2026-10-12', rank: 1, coins: 500 });
    expect(tx.guildSeason.create).toHaveBeenCalledWith({
      data: {
        month: 'players:week:2026-10-12',
        payouts: { participants: 12, rewarded: true, coins: 500 + 300 + 200 + 50 * 8 },
      },
    });
  });

  it('settles a week only once', async () => {
    tx.guildSeason.findUnique.mockResolvedValue({ month: 'players:week:2026-10-12' });
    const result = await settlePlayerWeek(NOW);
    expect(result.alreadySettled).toBe(true);
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.guildSeason.create).not.toHaveBeenCalled();
  });

  it('records an empty week without paying anyone', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    const result = await settlePlayerWeek(NOW);
    expect(result).toMatchObject({ participants: 0, coins: 0 });
    expect(tx.playerWeeklyResult.createMany).not.toHaveBeenCalled();
    expect(tx.guildSeason.create).toHaveBeenCalledOnce();
  });
});
