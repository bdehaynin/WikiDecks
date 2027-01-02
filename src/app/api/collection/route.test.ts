/**
 * app/api/collection/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the inclusive-OR rarity filter: single, multi and legacy
 * params all land in the Prisma `in` clause, and unknown tiers are ignored
 * rather than filtering everything out.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { cardsFriendsWant } from '@/lib/server/friends-want';
import { GET } from './route';

vi.mock('@/lib/server/scoped-search', async (original) => ({
  ...(await original<object>()),
  searchWithin: vi.fn(async (q: string | null) => (q ? ['c-2', 'c-1'] : null)),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/server/profile-access', () => ({
  canViewProfile: vi.fn(async (owner: string) => owner === 'u-friend'),
}));
vi.mock('@/lib/server/friends-want', () => ({
  friendsWantCount: vi.fn(async () => 4),
  cardsFriendsWant: vi.fn(),
  wishedAmong: vi.fn(async () => ['c-2']),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    userCard: { findMany: vi.fn(), count: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedUser = vi.mocked(prisma.user.findUnique);
const mockedCards = vi.mocked(prisma.userCard.findMany);

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue('u-1');
  mockedUser.mockResolvedValue({
    coins: 0,
    username: 'tester',
    subscriptionTier: 'FREE',
    subscriptionExpiresAt: null,
    _count: { collection: 0 },
    // The route only reads the whitelisted selection above.
  } as never);
  mockedCards.mockResolvedValue([]);
  vi.mocked(prisma.userCard.count).mockResolvedValue(0);
  vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
});

describe('GET /api/collection rarity filter', () => {
  it('leaves the tags and sets out of later pages', async () => {
    const response = await GET(new Request('http://localhost/api/collection?offset=60&facets=0'));
    expect(await response.json()).toMatchObject({ userTags: [], userCollections: [] });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
  it('matches the cards with the wishlist of a player who can be seen, and of nobody else', async () => {
    await GET(new Request('http://localhost/api/collection?wishedBy=u-friend'));
    expect(prisma.userCard.count).toHaveBeenLastCalledWith({
      where: {
        userId: 'u-1',
        card: {
          profileWantedBy: { some: { userId: 'u-friend' } },
          owners: { none: { userId: 'u-friend' } },
        },
      },
    });
    await GET(new Request('http://localhost/api/collection?wishedBy=u-private'));
    expect(prisma.userCard.count).toHaveBeenLastCalledWith({
      where: expect.objectContaining({ userId: 'u-1', id: { in: [] } }),
    });
  });
  it('marks what a trade partner wishes for, when their profile may be seen', async () => {
    const answer = async (query: string) =>
      (await GET(new Request(`http://localhost/api/collection${query}`))).json();
    expect((await answer('?tradeWith=u-friend')).wantedIds).toEqual(['c-2']);
    expect((await answer('?tradeWith=u-private')).wantedIds).toBeUndefined();
    expect((await answer('')).wantedIds).toBeUndefined();
  });
  it('matches the cards with the wishlists of accepted friends', async () => {
    vi.mocked(cardsFriendsWant).mockResolvedValue(['c-1', 'c-9']);
    await GET(new Request('http://localhost/api/collection?friendsWant=1&q=Physics'));
    expect(prisma.userCard.count).toHaveBeenLastCalledWith({
      where: {
        userId: 'u-1',
        AND: [{ cardId: { in: ['c-2', 'c-1'] } }, { cardId: { in: ['c-1', 'c-9'] } }],
      },
    });
  });
  it('separates matching copies from the total binder size for pagination', async () => {
    mockedUser.mockResolvedValue({
      coins: 0,
      username: 'tester',
      subscriptionTier: 'FREE',
      subscriptionExpiresAt: null,
      _count: { collection: 23 },
    } as never);
    vi.mocked(prisma.userCard.count).mockResolvedValue(1);
    const response = await GET(new Request('http://localhost/api/collection?favoritesOnly=1'));
    expect(await response.json()).toMatchObject({ totalCount: 23, filteredCount: 1 });
    expect(prisma.userCard.count).toHaveBeenCalledWith({
      where: { userId: 'u-1', isFavorite: true },
    });
  });
  it('answers limit=0 with the balance alone, without reading cards or tags', async () => {
    mockedUser.mockResolvedValue({
      coins: 340,
      username: 'tester',
      subscriptionTier: 'FREE',
      subscriptionExpiresAt: null,
      _count: { collection: 23 },
    } as never);
    const response = await GET(new Request('http://localhost/api/collection?limit=0'));
    expect(await response.json()).toMatchObject({
      coins: 340,
      totalCount: 23,
      cards: [],
      userTags: [],
    });
    expect(mockedCards).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
  it('requires sign-in', async () => {
    mockedUserId.mockResolvedValue(null);
    expect((await GET(new Request('http://localhost/api/collection'))).status).toBe(401);
  });

  it('passes multiple rarities as an inclusive OR', async () => {
    await GET(new Request('http://localhost/api/collection?rarities=RARE,SUPER_RARE'));
    const where = mockedCards.mock.calls[0]?.[0]?.where as {
      card?: { rarity?: { in?: string[] } };
    };
    expect(where.card?.rarity).toEqual({ in: ['RARE', 'SUPER_RARE'] });
  });

  it('merges the legacy single rarity param', async () => {
    await GET(new Request('http://localhost/api/collection?rarity=COMMON&rarities=PC,COMMON'));
    const where = mockedCards.mock.calls[0]?.[0]?.where as {
      card?: { rarity?: { in?: string[] } };
    };
    expect(where.card?.rarity).toEqual({ in: ['PC', 'COMMON'] });
  });

  it('ignores unknown tiers instead of emptying the collection', async () => {
    await GET(new Request('http://localhost/api/collection?rarities=BOGUS'));
    const where = mockedCards.mock.calls[0]?.[0]?.where as Record<string, unknown>;
    expect(where).not.toHaveProperty('card');
  });

  it('pages with skip/take, defaulting the offset to zero', async () => {
    await GET(new Request('http://localhost/api/collection?limit=60&offset=60'));
    const first = mockedCards.mock.calls[0]?.[0] as { skip?: number; take?: number };
    expect(first.skip).toBe(60);
    expect(first.take).toBe(60);

    // Facets are queried as a compact SQL distinct result, not as all copies.
    await GET(new Request('http://localhost/api/collection'));
    const second = mockedCards.mock.calls[1]?.[0] as { skip?: number; take?: number };
    expect(second.skip).toBe(0);
  });

  it('sorts by rarity, favorites and name by default, with explicit sort overrides', async () => {
    await GET(new Request('http://localhost/api/collection?sort=name'));
    expect(mockedCards.mock.calls.at(-1)?.[0]).toMatchObject({
      orderBy: [{ card: { displayTitle: 'asc' } }, { id: 'asc' }],
    });
    await GET(new Request('http://localhost/api/collection?sort=rarity'));
    expect(mockedCards.mock.calls.at(-1)?.[0]).toMatchObject({
      orderBy: [
        { card: { rarity: 'desc' } },
        { isFavorite: 'desc' },
        { card: { displayTitle: 'asc' } },
        { id: 'asc' },
      ],
    });
    await GET(new Request('http://localhost/api/collection'));
    expect(mockedCards.mock.calls.at(-1)?.[0]).toMatchObject({
      orderBy: [
        { card: { rarity: 'desc' } },
        { isFavorite: 'desc' },
        { card: { displayTitle: 'asc' } },
        { id: 'asc' },
      ],
    });
    await GET(new Request('http://localhost/api/collection?sort=defense'));
    expect(mockedCards.mock.lastCall?.[0]).toMatchObject({
      orderBy: [{ card: { def: 'desc' } }, { card: { atk: 'desc' } }, { id: 'asc' }],
    });
    await GET(new Request('http://localhost/api/collection?sort=date-added'));
    expect(mockedCards.mock.calls.at(-1)?.[0]).toMatchObject({
      orderBy: [{ acquiredAt: 'desc' }, { id: 'desc' }],
    });
  });

  it('builds dropdown facets from only distinct tag and category values', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      { kind: 'tag', value: 'trade-bait', count: 2 },
      { kind: 'category', value: 'Physics', count: 3 },
      { kind: 'category', value: 'Physics stubs', count: 1 },
    ] as never);
    const res = await GET(new Request('http://localhost/api/collection'));
    expect(await res.json()).toMatchObject({
      userTags: ['trade-bait'],
      userCollections: ['Physics'],
      userCollectionCounts: { Physics: 3 },
      friendsWant: 4,
    });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('clamps hostile offsets to zero', async () => {
    await GET(new Request('http://localhost/api/collection?offset=-40'));
    const args = mockedCards.mock.calls[0]?.[0] as { skip?: number };
    expect(args.skip).toBe(0);
  });

  it('filters by collection set and reports the held sets', async () => {
    const res = await GET(new Request('http://localhost/api/collection?category=Physics'));
    const where = mockedCards.mock.calls[0]?.[0]?.where as {
      card?: { primaryCategory?: string };
    };
    expect(where.card?.primaryCategory).toBe('Physics');
    const body = (await res.json()) as { userCollections: string[] };
    expect(body.userCollections).toEqual([]);
  });

  it('filters by every category containing a typed text', async () => {
    await GET(new Request('http://localhost/api/collection?categoryText=sportsmen'));
    expect(mockedCards.mock.calls[0]?.[0]?.where).toMatchObject({
      card: { primaryCategory: { contains: 'sportsmen', mode: 'insensitive' } },
    });
  });

  it('lists what answers a search, the best match first', async () => {
    const copy = (id: string, cardId: string) => ({ id, cardId, isShiny: false });
    mockedCards
      .mockResolvedValueOnce([copy('a', 'c-1'), copy('b', 'c-2'), copy('c', 'c-1')] as never)
      .mockResolvedValueOnce([]);
    await GET(new Request('http://localhost/api/collection?q=Physics&sort=best&limit=2'));
    expect(mockedCards.mock.calls[0]?.[0]?.where).toEqual({
      userId: 'u-1',
      AND: [{ cardId: { in: ['c-2', 'c-1'] } }],
    });
    expect(mockedCards.mock.calls[1]?.[0]?.where).toEqual({
      userId: 'u-1',
      id: { in: ['b', 'a'] },
    });
  });
});

it('lists only cards owned more than once with duplicatesOnly=1', async () => {
  vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ cardId: 'c-1' }] as never);
  await GET(new Request('http://localhost/api/collection?duplicatesOnly=1'));
  expect(mockedCards).toHaveBeenCalledWith(
    expect.objectContaining({ where: { userId: 'u-1', cardId: { in: ['c-1'] } } }),
  );
});

it('pages by pile with piles=1, keeping the order of the whole list', async () => {
  const face = { rarity: 'RARE', atk: 1, def: 1, categories: [], wikiTitle: 'x' };
  mockedCards.mockImplementation((async (query: { select?: object }) =>
    query.select
      ? [
          { id: 'b1', cardId: 'b', isShiny: false },
          { id: 'a1', cardId: 'a', isShiny: false },
          { id: 'b2', cardId: 'b', isShiny: false },
          { id: 'c1', cardId: 'c', isShiny: false },
        ]
      : ['a1', 'b1', 'b2'].map((id) => ({
          id,
          cardId: id[0],
          isShiny: false,
          tags: [],
          acquiredAt: new Date(),
          card: { ...face, id: id[0] },
        }))) as never);
  const response = await GET(new Request('http://localhost/api/collection?piles=1&limit=2'));
  const body = (await response.json()) as { cards: { userCardId: string }[]; pileTotal: number };
  expect(body.pileTotal).toBe(3);
  expect(body.cards.map((card) => card.userCardId)).toEqual(['b1', 'b2', 'a1']);
  expect(mockedCards).toHaveBeenLastCalledWith(
    expect.objectContaining({ where: { userId: 'u-1', id: { in: ['b1', 'b2', 'a1'] } } }),
  );
});
