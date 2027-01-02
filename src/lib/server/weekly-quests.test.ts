import { beforeEach, describe, expect, it, vi } from 'vitest';

const tx = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), update: vi.fn() },
  weeklyQuestClaim: { findMany: vi.fn(), create: vi.fn() },
  playerActivity: { findMany: vi.fn(), count: vi.fn() },
  packPurchase: { count: vi.fn() },
  bid: { findMany: vi.fn() },
  auction: { count: vi.fn() },
  trade: { count: vi.fn() },
  friendship: { count: vi.fn() },
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: { ...tx, $transaction: vi.fn((run: (client: typeof tx) => unknown) => run(tx)) },
}));
import { claimWeeklyQuest, weeklyQuestBoard } from './weekly-quests';
import { weeklyQuests } from '@/lib/weekly-quests';

const NOW = Date.UTC(2026, 11, 16, 12);

function progressEverywhere(amount: number) {
  tx.playerActivity.findMany.mockResolvedValue(
    Array.from({ length: amount }, (_, i) => ({ sourceKey: `wikibattle:${i}`, points: 500 })),
  );
  tx.packPurchase.count.mockResolvedValue(amount);
  tx.playerActivity.count.mockResolvedValue(0);
  tx.bid.findMany.mockResolvedValue(
    Array.from({ length: amount }, (_, i) => ({ auctionId: `a${i}` })),
  );
  tx.auction.count.mockResolvedValue(amount);
  tx.trade.count.mockResolvedValue(amount);
  tx.friendship.count.mockResolvedValue(amount);
}

beforeEach(() => {
  vi.clearAllMocks();
  tx.user.findUnique.mockResolvedValue({ isBot: false });
  tx.user.update.mockResolvedValue({ coins: 140 });
  tx.weeklyQuestClaim.findMany.mockResolvedValue([]);
});

describe('weekly quests on the server', () => {
  it('counts progress and caps it at the goal', async () => {
    progressEverywhere(9);
    const board = await weeklyQuestBoard('me', NOW);
    expect(board.quests).toHaveLength(3);
    expect(board.quests.every((q) => q.done && q.progress === q.goal)).toBe(true);
    expect(board.bonus).toEqual({ coins: 60, ready: true, claimed: false });
  });

  it('counts free and daily PRO packs as boosters opened', async () => {
    progressEverywhere(0);
    tx.packPurchase.count.mockResolvedValue(1);
    tx.playerActivity.count.mockResolvedValue(2);
    // The week of 28 December 2026 asks for three boosters.
    const board = await weeklyQuestBoard('me', Date.UTC(2026, 11, 30, 12));
    expect(board.quests.find((q) => q.id === 'open_boosters')).toMatchObject({
      progress: 3,
      done: true,
    });
  });

  it('only counts a group battle for the player who won it', async () => {
    progressEverywhere(0);
    tx.playerActivity.findMany.mockResolvedValue([
      { sourceKey: 'group:r1:me', points: 5 },
      { sourceKey: 'group:r2:me', points: 15 },
    ]);
    const board = await weeklyQuestBoard('me', Date.UTC(2026, 11, 9, 12));
    const wins = board.quests.find((q) => q.id === 'win_battles');
    if (wins) expect(wins.progress).toBe(1);
  });

  it('points to quick match only while there is someone to play it', async () => {
    progressEverywhere(0);
    const hint = async () =>
      (await weeklyQuestBoard('me', Date.UTC(2027, 0, 6, 12))).quests.find(
        (q) => q.id === 'win_battles',
      )?.hint;
    vi.stubEnv('BOTS_ENABLED', '1');
    expect(await hint()).toMatch(/^Quick match/);
    vi.stubEnv('BOTS_ENABLED', '');
    expect(await hint()).toBe('Challenge another player. Only wins that pay WikiCoins count.');
    vi.unstubAllEnvs();
  });

  it('pays a finished quest and refuses a second claim or an unfinished one', async () => {
    progressEverywhere(9);
    const first = weeklyQuests(NOW)[0]!;
    await expect(claimWeeklyQuest('me', first.id, NOW)).resolves.toEqual({
      claimId: first.id,
      coins: first.coins,
      balance: 140,
    });
    expect(tx.weeklyQuestClaim.create).toHaveBeenCalledWith({
      data: { userId: 'me', weekKey: '2026-12-14', questId: first.id, coins: first.coins },
    });
    tx.weeklyQuestClaim.findMany.mockResolvedValue([{ questId: first.id }]);
    await expect(claimWeeklyQuest('me', first.id, NOW)).rejects.toThrow('already claimed');
    tx.weeklyQuestClaim.findMany.mockResolvedValue([]);
    progressEverywhere(0);
    await expect(claimWeeklyQuest('me', 'bonus', NOW)).rejects.toThrow('Finish the quest');
  });

  it('gives the game’s own players nothing', async () => {
    tx.user.findUnique.mockResolvedValue({ isBot: true });
    await expect(claimWeeklyQuest('bot', 'bonus', NOW)).rejects.toThrow('No quests');
  });
});

describe('the add-a-friend quest', () => {
  it('counts friendships accepted this week, in either direction', async () => {
    progressEverywhere(0);
    tx.friendship.count.mockResolvedValue(1);
    const friendWeek = NOW + 7 * 86_400_000;
    const board = await weeklyQuestBoard('me', friendWeek);
    const quest = board.quests.find((q) => q.id === 'add_friend');
    expect(quest).toMatchObject({ progress: 1, done: true });
    const where = tx.friendship.count.mock.calls[0]![0].where;
    expect(where.status).toBe('ACCEPTED');
    expect(where.OR).toEqual([{ requesterId: 'me' }, { addresseeId: 'me' }]);
  });
});
