import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ queryRaw: vi.fn(), findMany: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: { $queryRaw: mocks.queryRaw, user: { findMany: mocks.findMany } },
}));

import { clearLeaderboardCache, getLeaderboard, LEADERBOARD_CACHE_MS } from './guilds';

const playerRow = {
  id: 'u1',
  username: 'ada',
  cardCount: 12n,
  duelsWon: 3n,
  score: 9000n,
  lastSeen: new Date(0),
};
const guildRow = { id: 'g1', name: 'Readers', memberCount: 4n, cardCount: 80n, score: 120n };

/** Each board computes two raw queries: players, then guilds. */
function queueBoard() {
  mocks.queryRaw.mockImplementation((strings: TemplateStringsArray) =>
    Promise.resolve(strings.join('').includes('FROM users u') ? [playerRow] : [guildRow]),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  clearLeaderboardCache();
  queueBoard();
  mocks.findMany.mockResolvedValue([
    {
      id: 'u1',
      avatar: null,
      avatarCardId: null,
      avatarFocalX: 50,
      avatarFocalY: 50,
      avatarCard: null,
      achievements: [{ achievement: { code: 'FIRST_PACK' } }],
    },
  ]);
});

describe('getLeaderboard', () => {
  it('ranks in SQL and only loads profile details for the ranked players', async () => {
    const board = await getLeaderboard(1_000);
    expect(board.players).toEqual([
      {
        userId: 'u1',
        username: 'ada',
        cardCount: 12,
        duelsWon: 3,
        score: 9000,
        avatar: null,
        avatarCard: null,
        achievements: ['FIRST_PACK'],
        active: true,
      },
    ]);
    expect(board.guilds).toEqual([
      { guildId: 'g1', name: 'Readers', memberCount: 4, cardCount: 80, score: 120 },
    ]);
    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ['u1'] } } }),
    );
    // The player query carries the rarity bonuses and the duel bounty.
    const playerCall = mocks.queryRaw.mock.calls.find(([strings]) =>
      (strings as TemplateStringsArray).join('').includes('FROM users u'),
    )!;
    expect(playerCall.slice(1)).toEqual(
      expect.arrayContaining([expect.arrayContaining(['LEGENDARY']), 250, 20]),
    );
  });

  it('reuses a board for the cache window, then recomputes', async () => {
    await getLeaderboard(1_000);
    await getLeaderboard(1_000 + LEADERBOARD_CACHE_MS - 1);
    expect(mocks.findMany).toHaveBeenCalledOnce();
    await getLeaderboard(1_000 + LEADERBOARD_CACHE_MS);
    expect(mocks.findMany).toHaveBeenCalledTimes(2);
  });

  it('shares one in-flight computation and does not cache a failure', async () => {
    mocks.queryRaw.mockRejectedValueOnce(new Error('db down'));
    const [first, second] = [getLeaderboard(5_000), getLeaderboard(5_001)];
    await expect(first).rejects.toThrow('db down');
    await expect(second).rejects.toThrow('db down');
    queueBoard();
    await expect(getLeaderboard(5_002)).resolves.toMatchObject({ players: [{ userId: 'u1' }] });
  });

  it('counts wins from every 1v1 mode, wiki battles included', async () => {
    await getLeaderboard(1_000);
    const playerQuery = mocks.queryRaw.mock.calls
      .map(([strings]) => (strings as TemplateStringsArray).join(''))
      .find((sql) => sql.includes('FROM users u'));
    expect(playerQuery).toContain('FROM duels');
    expect(playerQuery).toContain('FROM tactical_duels');
    expect(playerQuery).toContain('FROM wiki_battles');
    expect(playerQuery).toContain("state->>'winnerId'");
  });

  it('leaves out empty accounts and marks players gone for 60 days as inactive', async () => {
    const board = await getLeaderboard(61 * 86_400_000);
    expect(board.players[0]?.active).toBe(false);
    const playerQuery = mocks.queryRaw.mock.calls
      .map(([strings]) => (strings as TemplateStringsArray).join(''))
      .find((sql) => sql.includes('FROM users u'));
    expect(playerQuery).toContain('COALESCE(p.card_count, 0) > 0 OR COALESCE(w.duels_won, 0) > 0');
  });
});
