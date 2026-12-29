import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as DailyCheckIn from './daily-check-in';

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findUniqueOrThrow: vi.fn(),
  updateMany: vi.fn(),
  findFirst: vi.fn(),
  getFeaturedFeed: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/wikipedia', () => ({ getFeaturedFeed: mocks.getFeaturedFeed }));
vi.mock('@/lib/prisma', () => {
  const client = {
    user: {
      findUnique: mocks.findUnique,
      findUniqueOrThrow: mocks.findUniqueOrThrow,
      updateMany: mocks.updateMany,
    },
    userCard: { findFirst: mocks.findFirst },
  };
  return {
    prisma: {
      ...client,
      $transaction: (fn: (tx: typeof client) => unknown) => fn(client),
    },
  };
});

let claimDailyCheckIn: typeof DailyCheckIn.claimDailyCheckIn;
let getDailyCheckIn: typeof DailyCheckIn.getDailyCheckIn;

const now = new Date('2026-12-16T03:00:00Z');
const yesterday = new Date('2026-12-15T00:00:00Z');

beforeEach(async () => {
  vi.clearAllMocks();
  // The module remembers a silent Wikipedia, so each test starts it afresh.
  vi.resetModules();
  ({ claimDailyCheckIn, getDailyCheckIn } = await import('./daily-check-in'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  mocks.getFeaturedFeed.mockResolvedValue({
    featured: { title: 'Halley’s Comet', displayTitle: 'Halley’s Comet', extract: '' },
    mostRead: [],
  });
  mocks.findUnique.mockResolvedValue({
    dailyStreak: 2,
    dailyStreakBest: 4,
    lastDailyClaimDate: yesterday,
    dailyStreakGraceUsed: false,
  });
  mocks.findFirst.mockResolvedValue(null);
  mocks.updateMany.mockResolvedValue({ count: 1 });
  mocks.findUniqueOrThrow.mockResolvedValue({
    dailyStreak: 3,
    dailyStreakBest: 4,
    lastDailyClaimDate: new Date('2026-12-16T00:00:00Z'),
    dailyStreakGraceUsed: false,
    coins: 515,
  });
});

describe('daily check-in', () => {
  it('shows the streak and the card of the day', async () => {
    const view = await getDailyCheckIn('u-1', now);
    expect(view).toMatchObject({
      day: '2026-12-16',
      status: { claimedToday: false, streak: 2, nextDay: 3, nextReward: 15 },
      cardOfTheDay: { title: 'Halley’s Comet', owned: false },
    });
  });

  it('still works when Wikipedia is down', async () => {
    mocks.getFeaturedFeed.mockRejectedValue(new Error('offline'));
    const view = await getDailyCheckIn('u-1', now);
    expect(view?.cardOfTheDay).toBeNull();
    expect(view?.status.nextDay).toBe(3);
    // The next players are answered at once, without asking it again.
    await getDailyCheckIn('u-2', now);
    expect(mocks.getFeaturedFeed).toHaveBeenCalledTimes(1);
  });

  it('asks Wikipedia once for everyone who arrives together', async () => {
    await Promise.all(['u-1', 'u-2', 'u-3'].map((id) => getDailyCheckIn(id, now)));
    expect(mocks.getFeaturedFeed).toHaveBeenCalledTimes(1);
  });

  it('pays the day reward plus the owned-card bonus, guarded on the last day', async () => {
    mocks.findFirst.mockResolvedValue({ id: 'uc-1' });
    const result = await claimDailyCheckIn('u-1', now);
    expect(result).toMatchObject({ ok: true, day: 3, reward: 15, bonus: 15, coins: 515 });
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: 'u-1', lastDailyClaimDate: yesterday },
      data: expect.objectContaining({ dailyStreak: 3, coins: { increment: 30 } }),
    });
  });

  it('pays nothing twice', async () => {
    mocks.findUnique.mockResolvedValue({
      dailyStreak: 3,
      dailyStreakBest: 4,
      lastDailyClaimDate: new Date('2026-12-16T00:00:00Z'),
      dailyStreakGraceUsed: false,
    });
    expect(await claimDailyCheckIn('u-1', now)).toEqual({ ok: false, code: 'ALREADY_CLAIMED' });
    expect(mocks.updateMany).not.toHaveBeenCalled();

    mocks.findUnique.mockResolvedValue({
      dailyStreak: 2,
      dailyStreakBest: 4,
      lastDailyClaimDate: yesterday,
      dailyStreakGraceUsed: false,
    });
    mocks.updateMany.mockResolvedValue({ count: 0 });
    expect(await claimDailyCheckIn('u-1', now)).toEqual({ ok: false, code: 'CONFLICT' });
  });
});
