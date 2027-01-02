import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  guilds: vi.fn(),
  winners: vi.fn(),
  scorers: vi.fn(),
  players: vi.fn(),
  push: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findMany: mocks.players } } }));
vi.mock('./guild-weekly', () => ({
  settleGuildWeek: mocks.guilds,
  lastWeekWinners: mocks.winners,
  weekScorers: mocks.scorers,
}));
vi.mock('./web-push', () => ({ sendWebPush: mocks.push }));

import { settleWeeklyPayouts } from './weekly-payouts';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.guilds.mockResolvedValue({ week: 'w', alreadySettled: false });
  mocks.winners.mockResolvedValue([]);
});

describe('settleWeeklyPayouts', () => {
  it('settles the guild week for the given moment', async () => {
    expect(await settleWeeklyPayouts(5)).toEqual({
      failed: false,
      result: { week: 'w', alreadySettled: false },
    });
    expect(mocks.guilds).toHaveBeenCalledWith(5);
  });

  it('reports a failure, so the daily job tries again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.guilds.mockRejectedValue(new Error('down'));
    expect((await settleWeeklyPayouts()).failed).toBe(true);
    expect(mocks.winners).not.toHaveBeenCalled();
  });

  it('tells the paid players whose day it is, once', async () => {
    mocks.winners.mockResolvedValue([{ guildId: 'g', name: 'Foxes', place: 1, coins: 100 }]);
    mocks.scorers.mockResolvedValue([{ userId: 'tokyo' }, { userId: 'paris' }, { userId: 'x' }]);
    mocks.players.mockResolvedValue([
      { id: 'tokyo', timeZone: 'Asia/Tokyo' },
      { id: 'paris', timeZone: 'Europe/Paris' },
      { id: 'x', timeZone: null },
    ]);
    // 9 AM in Tokyo, 1 AM in Paris.
    const monday = Date.parse('2027-01-04T00:10:00Z');
    await settleWeeklyPayouts(monday);
    expect(mocks.push.mock.calls).toEqual([
      [
        'tokyo',
        {
          title: 'Foxes finished 1st last week',
          body: 'You scored for the guild, so 100 WikiCoins are in your balance.',
          url: '/rewards/rankings',
          tag: 'guild-week:2026-12-28',
        },
      ],
    ]);
    mocks.guilds.mockResolvedValue({ week: 'w', alreadySettled: true });
    await settleWeeklyPayouts(monday);
    expect(mocks.push).toHaveBeenCalledTimes(1);
  });
});
