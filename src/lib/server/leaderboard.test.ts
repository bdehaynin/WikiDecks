import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ queryRaw: vi.fn(), findMany: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: { $queryRaw: mocks.queryRaw, user: { findMany: mocks.findMany } },
}));

import { getGuildBoard, getHallOfFame, LEADERBOARD_CACHE_MS, LEADERBOARD_SIZE } from './guilds';
import { clearLeaderboardCache } from './board-cache';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const RECENT = new Date('2026-12-19T00:00:00Z');
const LONG_AGO = new Date('2026-09-01T00:00:00Z');

function playerRow(id: string, score: number, lastSeen: Date = RECENT) {
  return { id, username: id, cardCount: 12n, duelsWon: 3n, score: BigInt(score), lastSeen };
}

function guildRow(id: string, playerCount: number, score: number) {
  return {
    id,
    name: id,
    memberCount: 4n,
    playerCount: BigInt(playerCount),
    cardCount: 80n,
    score: BigInt(score),
  };
}

let players = [playerRow('ada', 9000), playerRow('ben', 8000)];
let guilds = [guildRow('g1', 3, 120)];

function sqlOf(call: unknown[]): string {
  return (call[0] as TemplateStringsArray).join('');
}

function playerCalls() {
  return mocks.queryRaw.mock.calls.filter((call) => sqlOf(call).includes('FROM users u'));
}

beforeEach(() => {
  vi.clearAllMocks();
  clearLeaderboardCache();
  players = [playerRow('ada', 9000), playerRow('ben', 8000)];
  guilds = [guildRow('g1', 3, 120)];
  mocks.queryRaw.mockImplementation((strings: TemplateStringsArray) =>
    Promise.resolve(strings.join('').includes('FROM users u') ? players : guilds),
  );
  mocks.findMany.mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
    Promise.resolve(
      where.id.in.map((id) => ({
        id,
        avatar: null,
        avatarCardId: null,
        avatarFocalX: 50,
        avatarFocalY: 50,
        avatarCard: null,
        achievements: id === 'ada' ? [{ achievement: { code: 'FIRST_PACK' } }] : [],
      })),
    ),
  );
});

describe('getHallOfFame', () => {
  it('ranks in SQL and only loads profile details for the shown players', async () => {
    const fame = await getHallOfFame('ben', 'all', [], NOW);
    expect(fame.players[0]).toEqual({
      rank: 1,
      userId: 'ada',
      username: 'ada',
      cardCount: 12,
      duelsWon: 3,
      score: 9000,
      avatar: null,
      avatarCard: null,
      achievements: ['FIRST_PACK'],
      active: true,
    });
    expect(fame.me).toEqual({ rank: 2, score: 8000, total: 2 });
    expect(fame.endsAt).toBeNull();
    // The all-time query carries the rarity bonuses and the duel bounty.
    expect(playerCalls()[0]!.slice(1)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ values: expect.arrayContaining(['LEGENDARY']) }),
        250,
        false,
      ]),
    );
  });

  it('ranks the season on cards added this UTC month, with no win bounty', async () => {
    const fame = await getHallOfFame(null, 'season', [], NOW);
    expect(fame.season).toBe('2026-12');
    expect(fame.seasonLabel).toBe('December 2026');
    expect(fame.endsAt).toBe('2027-01-01T00:00:00.000Z');
    const [call] = playerCalls();
    expect(sqlOf(call!)).toContain('uc."acquiredAt" >=');
    expect(call!.slice(1)).toEqual(
      expect.arrayContaining([
        true,
        new Date('2026-12-01T00:00:00Z'),
        new Date('2027-01-01T00:00:00Z'),
      ]),
    );
  });

  it('keeps the top rows, then adds the viewer and friends wherever they rank', async () => {
    players = Array.from({ length: 30 }, (_, index) => playerRow(`p${index + 1}`, 1000 - index));
    const fame = await getHallOfFame('p27', 'all', ['p25'], NOW);
    expect(fame.players).toHaveLength(LEADERBOARD_SIZE + 2);
    expect(fame.players.slice(-2).map((player) => [player.userId, player.rank])).toEqual([
      ['p25', 25],
      ['p27', 27],
    ]);
    expect(fame.total).toBe(30);
  });

  it('sets players gone for 60 days apart as Legends, out of the ranks', async () => {
    players = [playerRow('gone', 9999, LONG_AGO), playerRow('ada', 9000)];
    const fame = await getHallOfFame(null, 'all', [], NOW);
    expect(fame.players.map((player) => [player.userId, player.rank])).toEqual([['ada', 1]]);
    expect(fame.legends.map((player) => [player.userId, player.rank, player.active])).toEqual([
      ['gone', null, false],
    ]);
  });

  it('reuses a ranking per period for the cache window, then recomputes', async () => {
    await getHallOfFame(null, 'all', [], NOW);
    await getHallOfFame('ada', 'all', ['ben'], NOW + LEADERBOARD_CACHE_MS - 1);
    expect(playerCalls()).toHaveLength(1);
    await getHallOfFame(null, 'season', [], NOW);
    expect(playerCalls()).toHaveLength(2);
    await getHallOfFame(null, 'all', [], NOW + LEADERBOARD_CACHE_MS);
    expect(playerCalls()).toHaveLength(3);
  });

  it('shares one in-flight computation and does not cache a failure', async () => {
    mocks.queryRaw.mockRejectedValueOnce(new Error('db down'));
    const first = getHallOfFame(null, 'all', [], NOW);
    const second = getHallOfFame(null, 'all', [], NOW + 1);
    await expect(first).rejects.toThrow('db down');
    await expect(second).rejects.toThrow('db down');
    await expect(getHallOfFame(null, 'all', [], NOW + 2)).resolves.toMatchObject({
      players: [{ userId: 'ada' }, { userId: 'ben' }],
    });
  });

  it('counts wins from every 1v1 mode and leaves out empty accounts', async () => {
    await getHallOfFame(null, 'all', [], NOW);
    const sql = sqlOf(playerCalls()[0]!);
    expect(sql).toContain('FROM duels');
    expect(sql).toContain('FROM tactical_duels');
    expect(sql).toContain('FROM wiki_battles');
    expect(sql).toContain('"scoredWinnerId"');
    expect(sql).toContain('COALESCE(p.card_count, 0) > 0 OR COALESCE(w.duels_won, 0) > 0');
  });
});

describe('getGuildBoard', () => {
  it('lists only guilds with enough real players to win the weekly reward', async () => {
    guilds = [guildRow('big', 5, 300), guildRow('small', 2, 900), guildRow('quiet', 3, 0)];
    const board = await getGuildBoard(NOW);
    expect(board).toEqual([
      { guildId: 'big', name: 'big', memberCount: 4, playerCount: 5, cardCount: 80, score: 300 },
      { guildId: 'quiet', name: 'quiet', memberCount: 4, playerCount: 3, cardCount: 80, score: 0 },
    ]);
  });

  it('is cached like the other shared boards', async () => {
    await getGuildBoard(NOW);
    await getGuildBoard(NOW + 1);
    expect(mocks.queryRaw).toHaveBeenCalledOnce();
  });
});
