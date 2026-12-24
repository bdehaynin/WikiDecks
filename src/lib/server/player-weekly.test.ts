import { beforeEach, describe, expect, it, vi } from 'vitest';

const tx = vi.hoisted(() => ({
  guildSeason: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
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

    // u12 scored 200, below the 250 minimum: stored with 0 coins, never paid
    const stored = tx.playerWeeklyResult.createMany.mock.calls[0]![0].data;
    expect(stored).toHaveLength(12);
    expect(stored.find((row: { userId: string }) => row.userId === 'u12').coins).toBe(0);
    // 12 players: the top 10% cut-off is rank 3 (the podium floor), so ranks 4..11 are participants
    expect(stored.map((row: { coins: number }) => row.coins)).toEqual([
      500, 300, 200, 50, 50, 50, 50, 50, 50, 50, 50, 0,
    ]);
    expect(stored[0]).toMatchObject({ userId: 'u1', weekKey: '2026-10-12', rank: 1, coins: 500 });
    // The coins come from the stored results, once they are all there.
    expect(tx.$executeRaw.mock.calls[0]).toContain('2026-10-12');
    expect(tx.guildSeason.update).toHaveBeenCalledWith({
      where: { month: 'players:week:2026-10-12' },
      data: {
        payouts: { participants: 12, rewarded: true, coins: 500 + 300 + 200 + 50 * 8 },
      },
    });
  });

  it('settles a week only once', async () => {
    tx.guildSeason.findUnique.mockResolvedValue({ month: 'players:week:2026-10-12' });
    const result = await settlePlayerWeek(NOW);
    expect(result.alreadySettled).toBe(true);
    expect(tx.$executeRaw).not.toHaveBeenCalled();
    expect(tx.guildSeason.create).not.toHaveBeenCalled();
  });

  it('records an empty week without paying anyone', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    const result = await settlePlayerWeek(NOW);
    expect(result).toMatchObject({ participants: 0, coins: 0 });
    expect(tx.playerWeeklyResult.createMany).not.toHaveBeenCalled();
    expect(tx.guildSeason.create).toHaveBeenCalledOnce();
  });

  it('starts over when another tick takes the week first', async () => {
    tx.guildSeason.create.mockRejectedValueOnce(
      Object.assign(new Error('taken'), { code: 'P2002' }),
    );
    tx.guildSeason.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ month: 'players:week:2026-10-12' });
    expect((await settlePlayerWeek(NOW)).alreadySettled).toBe(true);
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
});
