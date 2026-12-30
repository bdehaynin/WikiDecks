import { beforeEach, describe, expect, it, vi } from 'vitest';
import { guildWeek } from '@/lib/guilds';

const tx = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  guildSeason: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  guildMember: { findMany: vi.fn() },
  user: { updateMany: vi.fn() },
}));
const transaction = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { ...tx, $transaction: transaction } }));
import { settleGuildWeek, weeklyGuildBoard } from './guild-weekly';
import { recordGuildActivity } from './guild-activity';

beforeEach(() => {
  vi.resetAllMocks();
  transaction.mockImplementation((run) => run(tx));
  tx.guildSeason.findUnique.mockResolvedValue(null);
  tx.$queryRaw.mockResolvedValue([]);
  tx.guildMember.findMany.mockResolvedValue([{ userId: 'one' }, { userId: 'two' }]);
});

describe('weekly guild competition', () => {
  it('uses Monday UTC across year boundaries and starts the next week exactly at midnight', () => {
    expect(guildWeek(Date.parse('2027-01-03T23:59:59Z')).key).toBe('2026-12-28');
    expect(guildWeek(Date.parse('2027-01-04T00:00:00Z')).key).toBe('2027-01-04');
    expect(guildWeek(Date.parse('2027-01-04T00:00:00Z')).resetInMs).toBe(604_800_000);
  });

  it('keeps scoring in the earning transaction, excludes sanctioned players and deduplicates source keys', async () => {
    await recordGuildActivity(tx as never, 'winner', 'battle:123', 'BATTLE', 500);
    const query = tx.$queryRaw.mock.calls[0]![0];
    expect(query.values).toContain('winner');
    expect(query.values).toContain('battle:123');
    expect(query.values).toContain(500);
    expect(query.strings.join('')).toContain('ON CONFLICT');
    expect(query.strings.join('')).toContain('guildScoringDisabled');
    tx.$queryRaw.mockClear();
    await recordGuildActivity(tx as never, 'loser', 'battle:123', 'BATTLE', 0);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('reads an inclusive start and exclusive end and excludes sanctioned contributors', async () => {
    await weeklyGuildBoard(tx as never, Date.parse('2026-10-14T12:00:00Z'));
    const query = tx.$queryRaw.mock.calls[0]![0];
    expect(query.values).toContainEqual(new Date('2026-10-12T00:00:00Z'));
    expect(query.values).toContainEqual(new Date('2026-10-19T00:00:00Z'));
    expect(query.strings.join('')).toContain('guildScoringDisabled');
  });

  it('pays the players who scored for each top guild, records the week atomically and never resets the live week', async () => {
    tx.$queryRaw.mockImplementation(async (query: { strings: string[] }) =>
      query.strings.join('').includes('HAVING')
        ? [{ userId: 'one' }, { userId: 'two' }]
        : ['first', 'second', 'third', 'fourth'].map((guildId, i) => ({
            guildId,
            score: 1000 - i,
            playerCount: 3,
          })),
    );
    const result = await settleGuildWeek(Date.parse('2026-10-19T00:10:00Z'));
    expect(result.week).toBe('2026-10-12');
    expect(result.payouts).toEqual([
      { guildId: 'first', place: 1, coins: 100, members: 2 },
      { guildId: 'second', place: 2, coins: 50, members: 2 },
      { guildId: 'third', place: 3, coins: 25, members: 2 },
    ]);
    expect(tx.user.updateMany).toHaveBeenCalledTimes(3);
    expect(tx.user.updateMany.mock.calls[0]![0]).toEqual({
      where: { id: { in: ['one', 'two'] } },
      data: { coins: { increment: 100 }, coinReason: expect.stringMatching(/^guild_weekly:/) },
    });
    expect(tx.guildSeason.create.mock.invocationCallOrder[0]).toBeLessThan(
      tx.user.updateMany.mock.invocationCallOrder[0]!,
    );
    expect(tx.guildSeason.update).toHaveBeenCalledWith({
      where: { month: 'week:2026-10-12' },
      data: { payouts: result.payouts },
    });
    // Any coin that moved meanwhile would undo a Serializable payout.
    expect(transaction.mock.calls[0]![1]).not.toHaveProperty('isolationLevel');
  });

  it('pays scorers who have left the guild, and not members who scored nothing', async () => {
    tx.$queryRaw.mockImplementation(async (query: { strings: string[] }) =>
      query.strings.join('').includes('HAVING')
        ? [{ userId: 'left-after-scoring' }]
        : [{ guildId: 'first', score: 500, playerCount: 4 }],
    );
    await settleGuildWeek(Date.parse('2026-10-19T00:10:00Z'));
    // Scorers come from the week's guild activity, not from today's member list.
    expect(tx.guildMember.findMany).not.toHaveBeenCalled();
    const scorerQuery = tx.$queryRaw.mock.calls
      .map((c) => c[0] as { strings: string[]; values: unknown[] })
      .find((q) => q.strings.join('').includes('HAVING'))!;
    const sql = scorerQuery.strings.join('');
    expect(sql).toContain('guild_activities');
    expect(sql).toContain('SUM(a.points) >= 1');
    expect(sql).toContain('guildScoringDisabled');
    expect(scorerQuery.values).toEqual([
      'first',
      new Date('2026-10-12T00:00:00Z'),
      new Date('2026-10-19T00:00:00Z'),
    ]);
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['left-after-scoring'] } },
      data: { coins: { increment: 100 }, coinReason: expect.stringMatching(/^guild_weekly:/) },
    });
  });

  it('skips guilds with fewer than 3 players and gives their place to the next guild', async () => {
    tx.$queryRaw.mockImplementation(async (query: { strings: string[] }) =>
      query.strings.join('').includes('HAVING')
        ? [{ userId: 'one' }]
        : [
            { guildId: 'solo', score: 900, playerCount: 1 },
            { guildId: 'team', score: 500, playerCount: 3 },
          ],
    );
    const result = await settleGuildWeek(Date.parse('2026-10-19T00:10:00Z'));
    expect(result.payouts).toEqual([{ guildId: 'team', place: 1, coins: 100, members: 1 }]);
    expect(tx.user.updateMany).toHaveBeenCalledOnce();
  });

  it('does not pay twice and rechecks the ledger after a serialization conflict', async () => {
    transaction.mockRejectedValueOnce({ code: 'P2034' });
    tx.guildSeason.findUnique.mockResolvedValue({ payouts: [{ coins: 100 }] });
    expect((await settleGuildWeek(Date.parse('2026-10-19T00:10:00Z'))).alreadySettled).toBe(true);
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
});
