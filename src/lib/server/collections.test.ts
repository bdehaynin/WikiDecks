import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { claimCategoryReward, getCollectionSetCards, getCollectionSets } from './collections';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    card: { findMany: vi.fn(), count: vi.fn() },
    userCard: { findMany: vi.fn() },
    categoryRewardClaim: { findMany: vi.fn() },
  },
}));
const tx = {
  card: { groupBy: vi.fn(), count: vi.fn() },
  userCard: { count: vi.fn() },
  categoryRewardClaim: { findUnique: vi.fn(), create: vi.fn() },
  user: { update: vi.fn() },
};
const mockedQueryRaw = vi.mocked(prisma.$queryRaw);
const mockedCards = vi.mocked(prisma.card.findMany);
const mockedOwnedCards = vi.mocked(prisma.userCard.findMany);
const mockedClaims = vi.mocked(prisma.categoryRewardClaim.findMany);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.$transaction).mockImplementation(
    async (fn: unknown) => (fn as (client: unknown) => unknown)(tx) as never,
  );
  tx.card.groupBy.mockResolvedValue([
    { rarity: 'COMMON', _count: { _all: 1 } },
    { rarity: 'RARE', _count: { _all: 1 } },
  ]);
  tx.categoryRewardClaim.findUnique.mockResolvedValue(null);
  tx.user.update.mockResolvedValue({ coins: 50 });
  mockedQueryRaw.mockResolvedValue([] as never);
  mockedCards.mockResolvedValue([] as never);
  mockedOwnedCards.mockResolvedValue([] as never);
  mockedClaims.mockResolvedValue([] as never);
});

describe('collection set browsing', () => {
  it('aggregates overview progress in the database and counts distinct owned cards', async () => {
    mockedQueryRaw.mockResolvedValue([
      { category: 'Science', rarity: 'COMMON', total: 2, owned: 1 },
      { category: 'Science', rarity: 'SUPER_RARE', total: 1, owned: 0 },
      { category: 'History', rarity: 'RARE', total: 4, owned: 4 },
    ] as never);
    mockedClaims.mockResolvedValue([] as never);

    const { sets } = await getCollectionSets('owner');
    expect(sets).toEqual([
      expect.objectContaining({
        category: 'History',
        owned: 4,
        total: 4,
        complete: true,
        reward: 75,
        rarities: ['RARE'],
      }),
      expect.objectContaining({
        category: 'Science',
        owned: 1,
        total: 3,
        complete: false,
        reward: 68,
        rarities: ['COMMON', 'SUPER_RARE'],
      }),
    ]);
    expect(mockedCards).not.toHaveBeenCalled();
    expect(mockedOwnedCards).not.toHaveBeenCalled();
    expect(mockedQueryRaw).toHaveBeenCalledOnce();
    expect(mockedQueryRaw.mock.calls[0]?.slice(1)).toEqual(['owner']);
    const query = String(mockedQueryRaw.mock.calls[0]?.[0]);
    expect(query).toContain('GROUP BY');
    expect(query).toContain('category_set_stats');
    expect(query).toContain('COUNT(DISTINCT c.id)');
    expect(query).not.toContain('COUNT(*) FILTER');
  });

  it('pages card details with a server cap, deterministic keyset and bounded ownership lookup', async () => {
    mockedCards.mockResolvedValue(
      Array.from({ length: 61 }, (_, index) => ({
        id: `card-${index}`,
        displayTitle: `Card ${index}`,
        imageUrl: null,
        customImageUrl: null,
        wikiTitle: `Card ${index}`,
        rarity: 'COMMON',
        atk: 10,
        def: 10,
        pageviews: 1000 - index,
      })) as never,
    );
    mockedOwnedCards.mockResolvedValue([{ cardId: 'card-0' }] as never);

    const cursor = Buffer.from(JSON.stringify({ pageviews: 900, id: 'card-99' })).toString(
      'base64url',
    );
    const result = await getCollectionSetCards('owner', {
      category: 'Science',
      search: 'atom',
      rarity: 'COMMON',
      cursor,
    });

    expect(result.cards).toHaveLength(60);
    expect(result.cards[0]?.owned).toBe(true);
    expect(result.nextCursor).toBeTruthy();
    const query = mockedCards.mock.calls[0]?.[0] as {
      where: Record<string, unknown>;
      take: number;
    };
    expect(query.take).toBe(61);
    expect(query.where).toMatchObject({ primaryCategory: 'Science', rarity: 'COMMON' });
    expect(query.where.AND).toHaveLength(2);
    expect(JSON.stringify(query.where.AND)).toContain('pageviews');
    expect(mockedOwnedCards.mock.calls[0]?.[0]).toMatchObject({
      where: { userId: 'owner', cardId: { in: expect.any(Array) } },
    });
    expect(
      (mockedOwnedCards.mock.calls[0]?.[0]?.where as { cardId: { in: string[] } }).cardId.in,
    ).toHaveLength(60);
  });

  it('rejects malformed cursors before querying the catalogue', async () => {
    await expect(
      getCollectionSetCards('owner', { category: 'Science', cursor: 'not-a-cursor' }),
    ).rejects.toThrow('Invalid collection cursor.');
    expect(mockedCards).not.toHaveBeenCalled();
  });
});

describe('set reward ownership', () => {
  it('does not let duplicate copies replace a missing article', async () => {
    tx.userCard.count.mockResolvedValue(200);
    tx.card.count.mockResolvedValue(1);
    expect(await claimCategoryReward('owner', 'Science')).toEqual({
      kind: 'incomplete',
      owned: 1,
      total: 2,
    });
    expect(tx.card.count).toHaveBeenCalledWith({
      where: { primaryCategory: 'Science', owners: { some: { userId: 'owner' } } },
    });
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('credits a set only when each distinct member article is owned', async () => {
    tx.card.count.mockResolvedValue(2);
    expect(await claimCategoryReward('owner', 'Science')).toMatchObject({ kind: 'ok', reward: 50 });
    expect(tx.categoryRewardClaim.create).toHaveBeenCalledOnce();
  });
  it('calculates a large set reward from grouped counts, not the number of rarity groups', async () => {
    tx.card.groupBy.mockResolvedValue([
      { rarity: 'COMMON', _count: { _all: 9000 } },
      { rarity: 'LEGENDARY', _count: { _all: 1000 } },
    ]);
    tx.card.count.mockResolvedValue(10000);
    expect(await claimCategoryReward('owner', 'Science')).toMatchObject({
      kind: 'ok',
      reward: 300000,
    });
    expect(tx.categoryRewardClaim.create).toHaveBeenCalledWith({
      data: { userId: 'owner', category: 'Science', reward: 300000 },
    });
  });
  it('does not issue a reward for an empty category', async () => {
    tx.card.groupBy.mockResolvedValue([]);
    expect(await claimCategoryReward('owner', 'Unknown')).toEqual({ kind: 'not_found' });
    expect(tx.user.update).not.toHaveBeenCalled();
  });
});
