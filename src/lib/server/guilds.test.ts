import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  membership: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  roster: vi.fn(),
  remove: vi.fn(),
  clearWishlist: vi.fn(),
  guild: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: mocks.transaction } }));

import { joinGuild, leaveGuild } from './guilds';

const tx = {
  guildMember: {
    findUnique: mocks.membership,
    count: mocks.count,
    create: mocks.create,
    findMany: mocks.roster,
    delete: mocks.remove,
  },
  guild: { findUnique: mocks.guild },
  guildWishlist: { deleteMany: mocks.clearWishlist },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.transaction.mockImplementation((run) => run(tx));
  mocks.membership.mockResolvedValue(null);
  mocks.guild.mockResolvedValue({ id: 'guild', name: 'Guild', accessType: 'OPEN', maxMembers: 20 });
  mocks.count.mockResolvedValue(20);
});

describe('guild membership concurrency', () => {
  it('rechecks capacity after a serialization race for the last seat', async () => {
    mocks.count.mockResolvedValueOnce(19).mockResolvedValue(20);
    mocks.transaction.mockImplementationOnce(async (run) => {
      await run(tx);
      throw { code: 'P2034' }; // PostgreSQL rolled back the losing insert.
    });

    expect(await joinGuild('player', 'guild')).toEqual({ kind: 'full', maxMembers: 20 });
    expect(mocks.transaction).toHaveBeenCalledTimes(2);
    expect(mocks.transaction).toHaveBeenLastCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it('turns a concurrent duplicate membership insert into an ordinary existing membership result', async () => {
    mocks.transaction.mockRejectedValueOnce({ code: 'P2002' });
    mocks.membership.mockResolvedValue({ guildId: 'other-guild' });
    expect(await joinGuild('player', 'guild')).toEqual({ kind: 'already_in_guild' });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('bounds contention retries and does not retry unrelated failures', async () => {
    const conflict = { code: 'P2034' };
    mocks.transaction.mockRejectedValue(conflict);
    await expect(joinGuild('player', 'guild')).rejects.toEqual(conflict);
    expect(mocks.transaction).toHaveBeenCalledTimes(3);

    mocks.transaction.mockClear();
    const unavailable = new Error('database unavailable');
    mocks.transaction.mockRejectedValue(unavailable);
    await expect(joinGuild('player', 'guild')).rejects.toThrow('database unavailable');
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });

  it('removes a former member’s guild wishlist in the same leave transaction', async () => {
    mocks.membership.mockResolvedValue({ guildId: 'guild', role: 'MEMBER' });
    mocks.guild.mockResolvedValue({ id: 'guild', leaderId: 'leader' });
    mocks.roster.mockResolvedValue([{ userId: 'leader', joinedAt: new Date() }]);
    expect(await leaveGuild('player')).toEqual({
      kind: 'ok',
      guildDeleted: false,
      newLeaderId: null,
    });
    expect(mocks.clearWishlist).toHaveBeenCalledWith({
      where: { userId: 'player', guildId: 'guild' },
    });
    expect(mocks.remove).toHaveBeenCalledWith({ where: { userId: 'player' } });
  });
});
