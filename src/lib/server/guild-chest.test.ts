import { beforeEach, describe, expect, it, vi } from 'vitest';

const tx = vi.hoisted(() => ({
  guildMember: { findUnique: vi.fn() },
  guildChestClaim: { findMany: vi.fn(), create: vi.fn() },
  user: { update: vi.fn() },
  guildSeason: { findMany: vi.fn(), createMany: vi.fn() },
  $queryRaw: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: { $transaction: vi.fn((run: (client: typeof tx) => unknown) => run(tx)) },
}));
import { claimGuildChest, keepReachedChests } from './guild-chest';

const NOW = Date.UTC(2026, 11, 16, 12);

function member(guildScoringDisabled = false) {
  return { guildId: 'g', userId: 'me', user: { guildScoringDisabled } };
}

beforeEach(() => {
  vi.clearAllMocks();
  tx.guildChestClaim.findMany.mockResolvedValue([]);
  tx.guildSeason.findMany.mockResolvedValue([]);
  tx.user.update.mockResolvedValue({ coins: 125 });
});

describe('opening a guild chest', () => {
  it('pays a reached chest to a member who helped, once', async () => {
    tx.guildMember.findUnique.mockResolvedValue(member());
    // Three members; the guild is at the full target whatever this week's goal.
    tx.$queryRaw.mockResolvedValue([
      { userId: 'me', amount: 200 },
      { userId: 'b', amount: 0 },
      { userId: 'c', amount: 0 },
    ]);
    await expect(claimGuildChest('me', 3, NOW)).resolves.toEqual({
      tier: 3,
      name: 'Gold chest',
      coins: 100,
      balance: 125,
    });
    expect(tx.guildChestClaim.create).toHaveBeenCalledWith({
      data: { userId: 'me', guildId: 'g', weekKey: '2026-12-14', tier: 3, coins: 100 },
    });
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { coins: { increment: 100 }, coinReason: expect.stringMatching(/^guild_chest:/) },
      }),
    );
  });

  it('refuses members who did not help, chests not reached and second openings', async () => {
    tx.guildMember.findUnique.mockResolvedValue(member());
    tx.$queryRaw.mockResolvedValue([
      { userId: 'me', amount: 0 },
      { userId: 'b', amount: 200 },
    ]);
    await expect(claimGuildChest('me', 1, NOW)).rejects.toThrow('Help your guild');
    tx.$queryRaw.mockResolvedValue([{ userId: 'me', amount: 1 }]);
    await expect(claimGuildChest('me', 3, NOW)).rejects.toThrow('not reached');
    tx.$queryRaw.mockResolvedValue([{ userId: 'me', amount: 200 }]);
    tx.guildChestClaim.findMany.mockResolvedValue([{ tier: 1 }]);
    await expect(claimGuildChest('me', 1, NOW)).rejects.toThrow('already opened');
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('keeps a reached chest open when the roster changes', async () => {
    tx.$queryRaw.mockResolvedValue([{ userId: 'b', amount: 200 }]);
    await keepReachedChests(tx as never, 'g', NOW);
    const markers = [1, 2, 3].map((tier) => ({ month: `chest:2026-12-14:g:${tier}` }));
    expect(tx.guildSeason.createMany).toHaveBeenCalledWith({
      data: markers,
      skipDuplicates: true,
    });

    // The member who did most of the work left: the guild is far from the goal.
    tx.guildMember.findUnique.mockResolvedValue(member());
    tx.$queryRaw.mockResolvedValue([{ userId: 'me', amount: 1 }]);
    tx.guildSeason.findMany.mockResolvedValue(markers);
    await expect(claimGuildChest('me', 3, NOW)).resolves.toMatchObject({ tier: 3 });
  });

  it('keeps players outside a guild and the game’s own players out', async () => {
    tx.guildMember.findUnique.mockResolvedValue(null);
    await expect(claimGuildChest('me', 1, NOW)).rejects.toThrow('Join a guild');
    tx.guildMember.findUnique.mockResolvedValue(member(true));
    await expect(claimGuildChest('me', 1, NOW)).rejects.toThrow('guild rewards');
  });
});
