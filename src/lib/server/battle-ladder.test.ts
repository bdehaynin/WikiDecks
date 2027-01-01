/** Who a finished battle moves on the ranked ladder, and who it never touches. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: {} }));

import { RATED_GAMES_PER_PAIR, RATING_START } from '@/lib/battle-rating';
import { applyBattleRating } from './battle-ladder';

const NOW = new Date('2027-01-31T23:59:00Z');

interface Row {
  id: string;
  userId: string;
  season: string;
  rating: number;
  peak: number;
  games: number;
}

const tx = {
  user: { count: vi.fn() },
  wikiBattle: { count: vi.fn() },
  battleRating: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  $queryRaw: vi.fn(),
};

const row = (userId: string, rating: number, games = 20): Row => ({
  id: `row-${userId}`,
  userId,
  season: '2027-01',
  rating,
  peak: rating,
  games,
});

const rate = (winnerId: string | null, history: unknown[] = ['an attack']) =>
  applyBattleRating(
    tx as never,
    'battle-1',
    { players: [{ id: 'ada' }, { id: 'bo' }], winnerId, history },
    NOW,
  );

beforeEach(() => {
  vi.clearAllMocks();
  tx.user.count.mockResolvedValue(0);
  tx.wikiBattle.count.mockResolvedValue(0);
  tx.battleRating.findUnique.mockReset();
  tx.battleRating.findFirst.mockResolvedValue(null);
  tx.battleRating.create.mockImplementation(({ data }) =>
    Promise.resolve({ id: `row-${data.userId}`, games: 0, ...data }),
  );
});

describe('applyBattleRating', () => {
  it('leaves the ladder alone when nobody attacked', async () => {
    expect(await rate('ada', [])).toBeNull();
    expect(tx.battleRating.update).not.toHaveBeenCalled();
  });

  it('never rates a match against a player run by the game', async () => {
    tx.user.count.mockResolvedValue(1);
    expect(await rate('ada')).toEqual({ season: '2027-01', rated: false, reason: 'practice' });
    expect(tx.battleRating.create).not.toHaveBeenCalled();
    expect(tx.battleRating.update).not.toHaveBeenCalled();
  });

  it('stops counting the same two players after a few battles in a season', async () => {
    tx.wikiBattle.count.mockResolvedValue(RATED_GAMES_PER_PAIR);
    expect(await rate('ada')).toMatchObject({ rated: false, reason: 'repeat_opponent' });
    expect(tx.battleRating.update).not.toHaveBeenCalled();
    // Either of the two may have sent the challenge, and this battle is not one of the earlier ones.
    expect(tx.wikiBattle.count).toHaveBeenCalledWith({
      where: {
        id: { not: 'battle-1' },
        ratingSeason: '2027-01',
        OR: [
          { challengerId: 'ada', opponentId: 'bo' },
          { challengerId: 'bo', opponentId: 'ada' },
        ],
      },
    });
  });

  it('gives the winner exactly what the loser gives up, and keeps the best rating reached', async () => {
    tx.battleRating.findUnique.mockImplementation(({ where }) => {
      const { userId } = where.userId_season;
      return Promise.resolve(userId === 'ada' ? row('ada', 1100) : row('bo', 1200));
    });
    const result = await rate('ada');
    if (!result?.rated) throw new Error('expected a rated battle');
    const [ada, bo] = result.changes;
    expect(ada!.after).toBeGreaterThan(1100);
    expect(ada!.after - ada!.before).toBe(bo!.before - bo!.after);
    expect(tx.battleRating.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'row-ada' },
      data: {
        rating: ada!.after,
        peak: ada!.after,
        games: { increment: 1 },
        wins: { increment: 1 },
        losses: { increment: 0 },
        draws: { increment: 0 },
      },
    });
    expect(tx.battleRating.update.mock.calls[1]![0].data).toMatchObject({
      rating: bo!.after,
      peak: 1200,
      wins: { increment: 0 },
      losses: { increment: 1 },
    });
  });

  it('counts a draw for both', async () => {
    const result = await rate(null);
    expect(result).toMatchObject({
      rated: true,
      changes: [
        { userId: 'ada', before: RATING_START, after: RATING_START },
        { userId: 'bo', before: RATING_START, after: RATING_START },
      ],
    });
    for (const [call] of tx.battleRating.update.mock.calls) {
      expect(call.data).toMatchObject({
        wins: { increment: 0 },
        losses: { increment: 0 },
        draws: { increment: 1 },
      });
    }
  });

  it('starts a new season halfway back from the last one', async () => {
    tx.battleRating.findFirst.mockImplementation(({ where }) =>
      Promise.resolve(where.userId === 'ada' ? { rating: 1400 } : null),
    );
    const result = await rate('bo');
    if (!result?.rated) throw new Error('expected a rated battle');
    expect(result.changes.map((change) => change.before)).toEqual([1200, RATING_START]);
  });
});
