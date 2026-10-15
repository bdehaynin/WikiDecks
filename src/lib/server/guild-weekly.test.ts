import { beforeEach, describe, expect, it, vi } from 'vitest';
import { guildWeek } from '@/lib/guilds';

const tx = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  guildSeason: { findUnique: vi.fn(), create: vi.fn() },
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

  it('pays members directly, records the week atomically and never resets the live week', async () => {
    tx.$queryRaw.mockResolvedValue(
      ['first', 'second', 'third', 'fourth'].map((guildId, i) => ({ guildId, score: 1000 - i })),
    );
    const result = await settleGuildWeek(Date.parse('2026-10-19T00:10:00Z'));
    expect(result.week).toBe('2026-10-12');
    expect(result.payouts).toEqual([
      { guildId: 'first', place: 1, coins: 100, members: 2 },
      { guildId: 'second', place: 2, coins: 50, members: 2 },
      { guildId: 'third', place: 3, coins: 25, members: 2 },
    ]);
    expect(tx.user.updateMany).toHaveBeenCalledTimes(3);
    expect(tx.guildSeason.create).toHaveBeenCalledWith({
      data: { month: 'week:2026-10-12', payouts: result.payouts },
    });
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
    expect(tx.guildMember.findMany.mock.calls[0]![0].where.joinedAt.lt).toEqual(
      new Date('2026-10-19T00:00:00Z'),
    );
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
