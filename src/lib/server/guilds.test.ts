import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  queryRaw: vi.fn(),
  membership: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  roster: vi.fn(),
  remove: vi.fn(),
  clearWishlist: vi.fn(),
  guild: vi.fn(),
  season: vi.fn(),
  seasonCreate: vi.fn(),
  guildRows: vi.fn(),
  guildUpdate: vi.fn(),
  guildUpdateMany: vi.fn(),
  memberUpdateMany: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: { $transaction: mocks.transaction, $queryRaw: mocks.queryRaw },
}));

import { joinGuild, leaveGuild, listGuilds } from './guilds';

const tx = {
  guildMember: {
    findUnique: mocks.membership,
    count: mocks.count,
    create: mocks.create,
    findMany: mocks.roster,
    delete: mocks.remove,
    updateMany: mocks.memberUpdateMany,
  },
  guild: {
    findUnique: mocks.guild,
    findMany: mocks.guildRows,
    update: mocks.guildUpdate,
    updateMany: mocks.guildUpdateMany,
    delete: vi.fn(),
  },
  guildWishlist: { deleteMany: mocks.clearWishlist },
  guildMessage: { create: vi.fn() },
  guildInvitation: { deleteMany: vi.fn(), findUnique: vi.fn() },
  guildSeason: { findUnique: mocks.season, create: mocks.seasonCreate },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.transaction.mockImplementation((run) => run(tx));
  mocks.membership.mockResolvedValue(null);
  mocks.guild.mockResolvedValue({ id: 'guild', name: 'Guild', accessType: 'OPEN', maxMembers: 20 });
  mocks.count.mockResolvedValue(20);
  mocks.season.mockResolvedValue(null);
  mocks.seasonCreate.mockResolvedValue({});
  mocks.guildRows.mockResolvedValue([]);
  mocks.guildUpdate.mockResolvedValue({});
  mocks.guildUpdateMany.mockResolvedValue({ count: 0 });
  mocks.memberUpdateMany.mockResolvedValue({ count: 0 });
});

// Covered on its own in guild-chest.test.ts.
vi.mock('./guild-chest', () => ({ keepReachedChests: vi.fn() }));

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
    expect(mocks.transaction).toHaveBeenCalledTimes(7);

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

describe('explicit leadership succession', () => {
  it('requires transfer before a leader with remaining members can leave', async () => {
    mocks.membership.mockResolvedValue({ guildId: 'guild', role: 'LEADER' });
    mocks.guild.mockResolvedValue({ id: 'guild', leaderId: 'leader' });
    mocks.roster.mockResolvedValue([{ userId: 'member', joinedAt: new Date() }]);
    expect(await leaveGuild('leader')).toEqual({ kind: 'transfer_required' });
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.clearWishlist).not.toHaveBeenCalled();
  });
});

describe('leaving a guild shared with players run by the game', () => {
  it('lets a leader alone with game-run players leave, closing the guild', async () => {
    mocks.membership.mockResolvedValue({ guildId: 'guild', role: 'LEADER' });
    mocks.guild.mockResolvedValue({ id: 'guild', leaderId: 'leader', isHouse: false });
    mocks.roster.mockResolvedValue([
      { userId: 'bot_PNJ', joinedAt: new Date(), user: { isBot: true } },
    ]);
    expect(await leaveGuild('leader')).toEqual({
      kind: 'ok',
      guildDeleted: true,
      newLeaderId: null,
    });
  });
});

describe('guild directory ranking', () => {
  it('uses a parameterized global score aggregate and converts database counts', async () => {
    const createdAt = new Date('2026-01-02T03:04:05.000Z');
    mocks.queryRaw.mockResolvedValue([
      {
        id: 'older-winner',
        name: 'Older Winner',
        tag: 'OLD',
        description: null,
        iconUrl: null,
        monthlyPoints: 25,
        coinsVault: 100,
        maxMembers: 20,
        isHouse: false,
        leader: 'captain',
        memberCount: 3n,
        playerCount: 2n,
        cardCount: 125n,
        score: 8765n,
        createdAt,
      },
    ]);

    await expect(listGuilds('Old')).resolves.toEqual({
      guilds: [
        {
          id: 'older-winner',
          name: 'Older Winner',
          tag: 'OLD',
          description: null,
          iconUrl: null,
          monthlyPoints: 25,
          coinsVault: 100,
          leader: 'captain',
          memberCount: 3,
          playerCount: 2,
          maxMembers: 20,
          cardCount: 125,
          score: 8765,
          createdAt: createdAt.toISOString(),
          isHouse: false,
        },
      ],
    });

    const [template, ...parameters] = mocks.queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    const sql = [...template].join(' ');
    expect(sql).toContain('FROM guild_members gm');
    expect(sql).toContain('FROM user_cards uc');
    expect(sql).toContain('FROM guild_activities a');
    expect(sql).toContain('guildScoringDisabled');
    expect(sql).toContain('ORDER BY top.score DESC, g.id ASC');
    expect(parameters).toContain('Old');
    expect(parameters).toContain(100);
    expect(parameters).toContain(true);
  });
});
