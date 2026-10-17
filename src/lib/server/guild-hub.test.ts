import { beforeEach, describe, expect, it, vi } from 'vitest';
const tx = vi.hoisted(() => ({
  guildMember: { findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
  guild: { update: vi.fn() },
  guildWishlist: { deleteMany: vi.fn() },
  guildInvitation: { upsert: vi.fn(), deleteMany: vi.fn() },
  friendship: { findFirst: vi.fn() },
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: vi.fn((run) => run(tx)) } }));
import { manageGuild } from './guild-hub';

beforeEach(() => vi.resetAllMocks());
// resetAllMocks preserves the transaction's original implementation in Vitest.
describe('guild leader and invite permissions', () => {
  it('allows an ordinary member to invite a mutual friend', async () => {
    tx.guildMember.findUnique
      .mockResolvedValueOnce({ guildId: 'g', role: 'MEMBER' })
      .mockResolvedValueOnce(null);
    tx.friendship.findFirst.mockResolvedValue({ id: 'friend' });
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
      'another member',
    );
    expect(tx.guildMember.delete).not.toHaveBeenCalled();
    tx.guildMember.findUnique.mockResolvedValue({ guildId: 'g', role: 'LEADER' });
    await manageGuild('leader', { action: 'kick', userId: 'target' });
    expect(tx.guildWishlist.deleteMany).toHaveBeenCalledWith({
      where: { guildId: 'g', userId: 'target' },
    });
  });
});
