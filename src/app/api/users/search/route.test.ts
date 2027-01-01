/**
 * app/api/users/search/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for player search: auth gating, query validation and the
 * relationship mapping. Prisma is mocked - matching and relationship mapping
 * live in the route.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { GET } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findMany: vi.fn() },
    friendship: { findMany: vi.fn() },
    userCard: { groupBy: vi.fn(async () => [{ userId: 'u-pal', _count: { _all: 12 } }]) },
  },
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedUsers = vi.mocked(prisma.user.findMany);
const mockedRelations = vi.mocked(prisma.friendship.findMany);

function userRow(id: string, username: string, profilePublic = true) {
  return {
    id,
    username,
    avatar: null,
    profilePublic,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
  mockedRelations.mockResolvedValue([]);
});

describe('GET /api/users/search', () => {
  it('returns nothing for guests and short queries', async () => {
    expect(
      await (await GET(new Request('http://localhost/api/users/search?q=ada'))).json(),
    ).toEqual({
      players: [],
    });

    mockedUserId.mockResolvedValue('u-me');
    const short = await GET(new Request('http://localhost/api/users/search?q=a'));
    expect(await short.json()).toEqual({ players: [] });
    expect(mockedUsers).not.toHaveBeenCalled();
  });

  it('takes an underscore as a letter of the name, not as "any letter"', async () => {
    mockedUserId.mockResolvedValue('u-me');
    mockedUsers.mockResolvedValue([]);
    await GET(new Request('http://localhost/api/users/search?q=a_b'));
    expect(mockedUsers.mock.calls.map(([query]) => query?.where?.username)).toEqual([
      { startsWith: 'a\\_b', mode: 'insensitive' },
      { contains: 'a\\_b', mode: 'insensitive' },
    ]);
  });

  it('maps relationships per match', async () => {
    mockedUserId.mockResolvedValue('u-me');
    mockedUsers.mockResolvedValue([
      userRow('u-me', 'Me Myself'),
      userRow('u-pal', 'Pal Onetwo'),
      userRow('u-x', 'X Pending', false),
      // Fixtures carry the route's selection only; the mock is model-typed.
    ] as never);
    mockedRelations.mockResolvedValue([
      { requesterId: 'u-x', addresseeId: 'u-me', status: 'PENDING' },
    ] as never);

    const res = await GET(new Request('http://localhost/api/users/search?q=zzz'));
    const body = (await res.json()) as {
      players: Array<{ id: string; username: string; cards: number | null; relationship: string }>;
    };
    expect(body.players).toHaveLength(3);
    expect(body.players.find((player) => player.id === 'u-me')?.relationship).toBe('self');
    expect(body.players.find((player) => player.id === 'u-pal')?.relationship).toBe('none');
    expect(body.players.find((player) => player.id === 'u-x')?.relationship).toBe('pending_in');
    expect(body.players.map((player) => player.cards)).toEqual([0, 12, null]);
    expect(body.players[0]).not.toHaveProperty('level');
    expect(body.players[0]).toEqual(
      expect.objectContaining({ username: expect.any(String), cards: expect.any(Number) }),
    );
  });

  it('lets a player ask again after a refusal, as the profile does', async () => {
    mockedUserId.mockResolvedValue('u-me');
    mockedUsers.mockResolvedValue([userRow('u-no', 'Said No'), userRow('u-sent', 'Sent')] as never);
    mockedRelations.mockResolvedValue([
      { id: 'f1', requesterId: 'u-me', addresseeId: 'u-no', status: 'REJECTED' },
      { id: 'f2', requesterId: 'u-me', addresseeId: 'u-sent', status: 'PENDING' },
    ] as never);

    const res = await GET(new Request('http://localhost/api/users/search?q=zzz'));
    const { players } = (await res.json()) as { players: Array<{ relationship: string }> };
    expect(players.map((player) => player.relationship)).toEqual(['none', 'pending_out']);
  });
});
