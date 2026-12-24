import { beforeEach, describe, expect, it, vi } from 'vitest';
const tx = vi.hoisted(() => ({
  guildMember: { findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
  guild: { update: vi.fn() },
  guildWishlist: { deleteMany: vi.fn() },
  guildInvitation: { upsert: vi.fn(), deleteMany: vi.fn() },
  friendship: { findFirst: vi.fn() },
  user: { findUnique: vi.fn() },
}));
vi.mock('server-only', () => ({}));
const keepReachedChests = vi.hoisted(() => vi.fn());
vi.mock('./guild-chest', () => ({ guildChest: vi.fn(), keepReachedChests }));
const db = vi.hoisted(() => ({
  guildActivity: { findMany: vi.fn() },
  guildChestClaim: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
}));
vi.mock('@/lib/prisma', () => ({ prisma: { ...db, $transaction: vi.fn((run) => run(tx)) } }));
import { guildEvents, manageGuild } from './guild-hub';

beforeEach(() => vi.resetAllMocks());
// resetAllMocks preserves the transaction's original implementation in Vitest.
describe('guild leader and invite permissions', () => {
  it('allows an ordinary member to invite a mutual friend', async () => {
    tx.guildMember.findUnique
      .mockResolvedValueOnce({ guildId: 'g', role: 'MEMBER' })
      .mockResolvedValueOnce(null);
    tx.friendship.findFirst.mockResolvedValue({ id: 'friend' });
    tx.user.findUnique.mockResolvedValueOnce({ isBot: true });
    await expect(manageGuild('member', { action: 'invite', userId: 'bot' })).rejects.toThrow(
      'does not take guild invitations',
    );
    tx.guildMember.findUnique
      .mockReset()
      .mockResolvedValueOnce({ guildId: 'g', role: 'MEMBER' })
      .mockResolvedValueOnce(null);
    tx.user.findUnique.mockResolvedValueOnce({ isBot: false });
    await manageGuild('member', { action: 'invite', userId: 'friend' });
    expect(tx.guildInvitation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { guildId: 'g', inviteeId: 'friend', inviterId: 'member' },
      }),
    );
  });

  it('rejects non-friend invitations and member attempts to kick or edit', async () => {
    tx.guildMember.findUnique.mockResolvedValue({ guildId: 'g', role: 'MEMBER' });
    tx.friendship.findFirst.mockResolvedValue(null);
    await expect(manageGuild('member', { action: 'invite', userId: 'stranger' })).rejects.toThrow(
      'Choose a friend to invite.',
    );
    await expect(manageGuild('member', { action: 'kick', userId: 'friend' })).rejects.toThrow(
      'guild leader',
    );
    await expect(manageGuild('member', { action: 'edit', name: 'Changed' })).rejects.toThrow(
      'guild leader',
    );
    expect(tx.guild.update).not.toHaveBeenCalled();
  });

  it('transfers both roles and the guild leader together', async () => {
    tx.guildMember.findUnique
      .mockResolvedValueOnce({ guildId: 'g', role: 'LEADER' })
      .mockResolvedValueOnce({ guildId: 'g', role: 'MEMBER' });
    await manageGuild('leader', { action: 'transfer', userId: 'new' });
    expect(tx.guildMember.update).toHaveBeenCalledWith({
      where: { userId: 'leader' },
      data: { role: 'MEMBER' },
    });
    expect(tx.guildMember.update).toHaveBeenCalledWith({
      where: { userId: 'new' },
      data: { role: 'LEADER' },
    });
    expect(tx.guild.update).toHaveBeenCalledWith({ where: { id: 'g' }, data: { leaderId: 'new' } });
  });

  it('cannot kick across guilds and removes a kicked member’s request', async () => {
    tx.guildMember.findUnique
      .mockResolvedValueOnce({ guildId: 'g', role: 'LEADER' })
      .mockResolvedValueOnce({ guildId: 'other' });
    await expect(manageGuild('leader', { action: 'kick', userId: 'outsider' })).rejects.toThrow(
      'no longer in your guild',
    );
    expect(tx.guildMember.delete).not.toHaveBeenCalled();
    tx.guildMember.findUnique.mockResolvedValue({ guildId: 'g', role: 'LEADER' });
    await manageGuild('leader', { action: 'kick', userId: 'target' });
    expect(tx.guildWishlist.deleteMany).toHaveBeenCalledWith({
      where: { guildId: 'g', userId: 'target' },
    });
    // The chests the guild already won are written down before the member goes.
    expect(keepReachedChests).toHaveBeenCalledExactlyOnceWith(tx, 'g');
    expect(keepReachedChests.mock.invocationCallOrder[0]).toBeLessThan(
      tx.guildMember.delete.mock.invocationCallOrder[0]!,
    );
  });
});

describe('guild activity feed', () => {
  it('merges scored actions and opened chests, newest first, with names', async () => {
    db.guildActivity.findMany.mockResolvedValue([
      { id: 'a1', userId: 'ana', kind: 'BATTLE', points: 500, createdAt: new Date('2026-12-18') },
      { id: 'a2', userId: 'bo', kind: 'GIFT', points: 50, createdAt: new Date('2026-12-16') },
    ]);
    db.guildChestClaim.findMany.mockResolvedValue([
      { id: 'c1', userId: 'bo', tier: 2, coins: 50, createdAt: new Date('2026-12-17') },
    ]);
    db.user.findMany.mockResolvedValue([
      { id: 'ana', username: 'Ana', isBot: false },
      { id: 'bo', username: 'Bo', isBot: false },
    ]);
    const events = await guildEvents('g');
    expect(events.map((e) => [e.kind, e.author.username, e.amount])).toEqual([
      ['BATTLE', 'Ana', 500],
      ['CHEST', 'Bo', 50],
      ['GIFT', 'Bo', 50],
    ]);
    expect(events[1]?.chest).toBe('Silver chest');
    expect(db.guildActivity.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { guildId: 'g', points: { gt: 0 } } }),
    );
  });
});
