import { beforeEach, describe, expect, it, vi } from 'vitest';

const tx = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  achievement: { upsert: vi.fn(), findMany: vi.fn() },
  userAchievement: { createMany: vi.fn() },
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: vi.fn((run) => run(tx)) } }));
vi.mock('./achievement-rows', () => ({ catalogueRowIds: vi.fn(async () => ['veteran']) }));

import { awardAchievements } from './guilds';

const given = () => tx.userAchievement.createMany.mock.calls[0]![0].data;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('awardAchievements', () => {
  it('rewards the rest of the guild when one member just deleted their account', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'ann' }, { id: 'cy' }]);
    await awardAchievements(['ann', 'gone', 'cy'], ['GUILD_VETERAN']);
    expect(given()).toEqual([
      { userId: 'ann', achievementId: 'veteran' },
      { userId: 'cy', achievementId: 'veteran' },
    ]);
  });

  it('asks nothing more for a single player', async () => {
    await awardAchievements(['ann'], ['GUILD_VETERAN']);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(given()).toEqual([{ userId: 'ann', achievementId: 'veteran' }]);
  });
});
