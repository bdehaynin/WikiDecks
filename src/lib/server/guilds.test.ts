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

import { joinGuild, leaveGuild, listGuilds, runMonthlyReset } from './guilds';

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

describe('monthly guild season settlement', () => {
  it('reads the season and board and pays/resets inside one serializable transaction', async () => {
    mocks.guildRows.mockResolvedValue([
      { id: 'first', name: 'First', monthlyPoints: 100 },
      { id: 'second', name: 'Second', monthlyPoints: 50 },
      { id: 'inactive', name: 'Inactive', monthlyPoints: 0 },
    ]);

    await expect(runMonthlyReset(Date.UTC(2026, 6, 1))).resolves.toEqual({
      month: '2026-06',
      payouts: [
        { guildId: 'first', place: 1, coins: 5000, name: 'First' },
        { guildId: 'second', place: 2, coins: 3000, name: 'Second' },
      ],
      guildsZeroed: 3,
      alreadySettled: false,
    });

    expect(mocks.transaction).toHaveBeenCalledOnce();
    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
    expect(mocks.season).toHaveBeenCalledWith({
      where: { month: '2026-06' },
      select: { id: true, payouts: true },
    });
    expect(mocks.guildUpdate).toHaveBeenCalledTimes(2);
    expect(mocks.guildUpdateMany).toHaveBeenCalledWith({ data: { monthlyPoints: 0 } });
    expect(mocks.memberUpdateMany).toHaveBeenCalledWith({
      data: { monthlyPointsContributed: 0 },
    });
    expect(mocks.seasonCreate).toHaveBeenCalledOnce();
  });

  it('does not pay or clear the board when the season is already settled', async () => {
    const payouts = [{ guildId: 'first', place: 1, coins: 5000, name: 'First' }];
    mocks.season.mockResolvedValue({ id: 'season', payouts });

    await expect(runMonthlyReset(Date.UTC(2026, 6, 1))).resolves.toEqual({
      month: '2026-06',
      payouts,
      guildsZeroed: 0,
      alreadySettled: true,
    });
    expect(mocks.guildRows).not.toHaveBeenCalled();
    expect(mocks.guildUpdate).not.toHaveBeenCalled();
    expect(mocks.guildUpdateMany).not.toHaveBeenCalled();
    expect(mocks.memberUpdateMany).not.toHaveBeenCalled();
    expect(mocks.seasonCreate).not.toHaveBeenCalled();
  });

  it('re-reads the board after a serialization conflict before committing season payouts', async () => {
    mocks.guildRows
      .mockResolvedValueOnce([
        { id: 'first', name: 'First', monthlyPoints: 100 },
        { id: 'second', name: 'Second', monthlyPoints: 50 },
      ])
      .mockResolvedValueOnce([
        { id: 'first', name: 'First', monthlyPoints: 100 },
        { id: 'second', name: 'Second', monthlyPoints: 200 },
      ]);
    mocks.transaction
      .mockImplementationOnce(async (run) => {
        await run(tx);
        throw { code: 'P2034' };
      })
      .mockImplementationOnce((run) => run(tx));

    const result = await runMonthlyReset(Date.UTC(2026, 6, 1));
    expect(result.payouts[0]).toEqual({
      guildId: 'second',
      place: 1,
      coins: 5000,
      name: 'Second',
    });
    expect(mocks.transaction).toHaveBeenCalledTimes(2);
    expect(mocks.guildRows).toHaveBeenCalledTimes(2);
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
    expect(sql).toContain('JOIN user_cards uc');
    expect(sql).toContain('FROM guild_activities a');
    expect(sql).toContain('guildScoringDisabled');
    expect(sql).toContain('ORDER BY gt.score DESC, g.id ASC');
    expect(parameters).toContain('Old');
    expect(parameters).toContain(100);
    expect(parameters).toContain(true);
  });
});
