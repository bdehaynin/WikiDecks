import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { COLLECTION_SET_REWARDS_BY_NAME } from '@/lib/collection-set-rewards';
import {
  claimCategoryReward,
  getCollectionSetCards,
  getCollectionSets,
  SET_CARD_PAGE_SIZE,
} from './collections';

vi.mock('./scoped-search', () => ({ searchWithin: vi.fn(async () => ['Card 3', 'Card 0']) }));
vi.mock('./friends-feed', () => ({ friendIds: vi.fn(async () => ['friend']) }));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));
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
  $queryRaw: vi.fn(),
  card: { groupBy: vi.fn(), count: vi.fn() },
  userCard: { count: vi.fn() },
  categoryRewardClaim: { findUnique: vi.fn(), create: vi.fn() },
  user: { findUnique: vi.fn(), update: vi.fn() },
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
  tx.$queryRaw.mockResolvedValue([] as never);
  tx.categoryRewardClaim.findUnique.mockResolvedValue(null);
  tx.user.findUnique.mockResolvedValue({
    coins: 0,
    profileTitle: null,
    unlockedProfileTitles: [],
  } as never);
  tx.user.findUnique.mockResolvedValue({
    coins: 0,
    profileTitle: null,
    unlockedProfileTitles: [],
  } as never);
  tx.user.update.mockResolvedValue({ coins: 50 });
  mockedQueryRaw.mockResolvedValue([] as never);
  mockedCards.mockResolvedValue([] as never);
  mockedOwnedCards.mockResolvedValue([] as never);
  mockedClaims.mockResolvedValue([] as never);
});

describe('collection set browsing', () => {
  it('aggregates overview progress in the database and counts distinct owned cards', async () => {
    mockedQueryRaw.mockResolvedValueOnce([
      {
        category: 'Pantheons of the World',
        description: 'A journey through the world’s mythic pantheons.',
        targetCount: 40,
        difficultyTier: 'Medium',
        rarity: 'COMMON',
        total: 25,
        available: 2,
        art: [
          {
            wikiTitle: 'Isis',
            title: 'Isis',
            views: 7,
            imageUrl: 'isis.jpg',
            customImageUrl: null,
          },
          { wikiTitle: 'Ra', title: 'Ra', views: 1, imageUrl: 'ra.jpg', customImageUrl: null },
        ],
      },
      {
        category: 'Pantheons of the World',
        description: 'A journey through the world’s mythic pantheons.',
        targetCount: 40,
        difficultyTier: 'Medium',
        rarity: 'SUPER_RARE',
        total: 25,
        available: 1,
        art: [
          {
            wikiTitle: 'Zeus',
            title: 'Zeus',
            views: 9,
            imageUrl: 'zeus.jpg',
            customImageUrl: null,
          },
          {
            wikiTitle: 'Odin',
            title: 'Odin',
            views: 5,
            imageUrl: 'odin.jpg',
            customImageUrl: null,
          },
        ],
      },
      {
        category: 'Cheeseboard of the World',
        description: 'Cheeseboard of the World from around the world.',
        targetCount: 240,
        difficultyTier: 'Apex',
        rarity: 'RARE',
        total: 25,
        available: 25,
      },
    ] as never);
    mockedQueryRaw.mockResolvedValueOnce([
      { category: 'Pantheons of the World', owned: 1 },
      { category: 'Cheeseboard of the World', owned: 25 },
    ] as never);
    mockedQueryRaw.mockResolvedValueOnce([
      { category: 'Pantheons of the World', wishlisted: 7 },
    ] as never);
    mockedClaims.mockResolvedValue([] as never);

    const { sets } = await getCollectionSets('owner');
    expect(sets).toEqual([
      expect.objectContaining({
        category: 'Cheeseboard of the World',
        rewardTitle: COLLECTION_SET_REWARDS_BY_NAME.get('Cheeseboard of the World')?.rewardTitle,
        description: 'Cheeseboard of the World from around the world.',
        targetCount: 240,
        difficultyTier: 'Apex',
        owned: 25,
        total: 25,
        complete: true,
        reward: COLLECTION_SET_REWARDS_BY_NAME.get('Cheeseboard of the World')?.rewardCoins,
        rarities: ['RARE'],
        wishlisted: 0,
      }),
      expect.objectContaining({
        category: 'Pantheons of the World',
        rewardTitle: COLLECTION_SET_REWARDS_BY_NAME.get('Pantheons of the World')?.rewardTitle,
        description: 'A journey through the world’s mythic pantheons.',
        targetCount: 40,
        difficultyTier: 'Medium',
        owned: 1,
        total: 25,
        complete: false,
        reward: COLLECTION_SET_REWARDS_BY_NAME.get('Pantheons of the World')?.rewardCoins,
        rarities: ['COMMON', 'SUPER_RARE'],
        wishlisted: 7,
        // The most read of the whole set first, whatever their rarity.
        covers: [
          { title: 'Zeus', imageUrl: 'zeus.jpg' },
          { title: 'Isis', imageUrl: 'isis.jpg' },
          { title: 'Odin', imageUrl: 'odin.jpg' },
        ],
      }),
    ]);
    expect(mockedCards).not.toHaveBeenCalled();
    expect(mockedOwnedCards).not.toHaveBeenCalled();
    // The shared list, then the player's own cards and wishlist counts per set.
    expect(mockedQueryRaw).toHaveBeenCalledTimes(3);
    const [shared, owned, wished] = mockedQueryRaw.mock.calls;
    expect(shared!.slice(1)).toEqual([]);
    expect(owned!.slice(1)).toEqual(['owner']);
    expect(String(owned![0])).toContain('COUNT(DISTINCT c.id)');
    expect(String(wished![0])).toContain('profile_wishlist');
    const query = String(shared![0]);
    expect(query).toContain('GROUP BY');
    expect(query).toContain('collection_set_members');
    expect(query).toContain('collection_set_definitions');
    expect(query).toContain('member_count');
    expect(query).not.toContain('COUNT(*) FILTER');
  });

  it('gives visitors the same list with no progress, from the shared list alone', async () => {
    mockedQueryRaw.mockResolvedValueOnce([
      {
        category: 'Pantheons of the World',
        theme: 'Culture',
        description: 'Gods and goddesses.',
        targetCount: 40,
        difficultyTier: 'Medium',
        rarity: 'COMMON',
        total: 25,
        available: 25,
      },
    ] as never);

    const first = await getCollectionSets(null);
    expect(first.sets).toEqual([
      expect.objectContaining({
        category: 'Pantheons of the World',
        theme: 'Culture',
        owned: 0,
        claimed: false,
        wishlisted: 0,
      }),
    ]);
    // Only the set list: no claims, no wishlist for a visitor.
    expect(mockedQueryRaw).toHaveBeenCalledTimes(1);
    expect(mockedClaims).not.toHaveBeenCalled();
    expect(String(mockedQueryRaw.mock.calls[0]?.[0])).toContain('d.family AS theme');
  });

  it('pages card details with a server cap, deterministic keyset and bounded ownership lookup', async () => {
    mockedQueryRaw.mockResolvedValue(
      Array.from({ length: SET_CARD_PAGE_SIZE + 1 }, (_, index) => ({
        id: `card-${index}`,
        pageId: index + 1,
        displayTitle: `Card ${index}`,
        imageUrl: null,
        customImageUrl: null,
        wikiTitle: `Card ${index}`,
        rarity: 'COMMON',
        atk: 10,
        def: 10,
        pageviews: 1000 - index,
        owned: index === 0,
        atAuction: index < 2,
        friendHas: index === 0 || index === 2,
      })) as never,
    );

    const cursor = Buffer.from(JSON.stringify({ pageviews: 900, id: 99 })).toString('base64url');
    const result = await getCollectionSetCards('owner', {
      category: 'Pantheons of the World',
      search: 'atom',
      rarity: 'COMMON',
      cursor,
    });

    expect(result.cards).toHaveLength(SET_CARD_PAGE_SIZE);
    expect(result.cards[0]?.owned).toBe(true);
    // Only a card still missing is worth a trip to the auctions.
    expect(result.cards.slice(0, 3).map((card) => card.atAuction)).toEqual([
      undefined,
      true,
      undefined,
    ]);
    expect(result.cards.slice(0, 3).map((card) => card.friendHas)).toEqual([
      undefined,
      undefined,
      true,
    ]);
    expect(result.nextCursor).toBeTruthy();
    const query = String(mockedQueryRaw.mock.calls[0]?.[0]);
    expect(query).toContain('collection_set_members');
    expect(query).toContain('m.wiki_title = ANY');
    expect(result.cards[3]?.matchRank).toBe(0);
    expect(query).toContain('c.pageviews');
    expect(query).toContain('LEFT JOIN cards');
    expect(query).toContain('LIMIT');
  });

  it('returns set members without playable cards as title-only placeholders', async () => {
    mockedQueryRaw.mockResolvedValue([
      {
        id: null,
        pageId: 987,
        displayTitle: 'Unloaded Wikipedia Article',
        imageUrl: null,
        customImageUrl: null,
        wikiTitle: 'Unloaded Wikipedia Article',
        rarity: null,
        atk: null,
        def: null,
        pageviews: null,
        owned: false,
      },
    ] as never);

    const result = await getCollectionSetCards('owner', {
      category: 'Pantheons of the World',
    });

    expect(result.cards).toEqual([
      {
        cardId: 'wiki-page-987',
        wikiTitle: 'Unloaded Wikipedia Article',
        displayTitle: 'Unloaded Wikipedia Article',
        imageUrl: null,
        rarity: null,
        rarityLabel: null,
        raritySlug: '',
        atk: 0,
        def: 0,
        power: 0,
        owned: false,
        playable: false,
      },
    ]);
  });

  it('rejects malformed cursors before querying the catalogue', async () => {
    await expect(
      getCollectionSetCards('owner', {
        category: 'Pantheons of the World',
        cursor: 'not-a-cursor',
      }),
    ).rejects.toThrow('Invalid collection cursor.');
    expect(mockedQueryRaw).not.toHaveBeenCalled();
  });
});

describe('set reward ownership', () => {
  it('does not let duplicate copies replace a missing article', async () => {
    tx.$queryRaw.mockResolvedValue([
      { total: 25, available: 20, owned: 1, rarities: ['COMMON'] },
    ] as never);
    expect(await claimCategoryReward('owner', 'Pantheons of the World')).toEqual({
      kind: 'incomplete',
      owned: 1,
      total: 25,
    });
    expect(String(tx.$queryRaw.mock.calls[0]?.[0])).toContain('collection_set_members');
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('does not pay rewards for sets smaller than twenty cards', async () => {
    expect(await claimCategoryReward('owner', 'Not a curated set')).toEqual({ kind: 'not_found' });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('credits the configured coin reward and unlocks its title only when every article is owned', async () => {
    tx.$queryRaw.mockResolvedValue([
      { total: 20, available: 20, owned: 20, rarities: ['COMMON'] },
    ] as never);
    expect(await claimCategoryReward('owner', 'The First Codebreakers')).toMatchObject({
      kind: 'ok',
      reward: 100,
      rewardTitle: 'Cipher Savant',
    });
    expect(tx.categoryRewardClaim.create).toHaveBeenCalledWith({
      data: { userId: 'owner', category: 'The First Codebreakers', reward: 100 },
    });
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          profileTitle: 'Cipher Savant',
          unlockedProfileTitles: ['Cipher Savant'],
        }),
      }),
    );
  });
  it('uses the configured apex reward rather than scaling from loaded-card counts', async () => {
    tx.$queryRaw.mockResolvedValue([
      { total: 700, available: 700, owned: 700, rarities: ['COMMON', 'LEGENDARY'] },
    ] as never);
    expect(await claimCategoryReward('owner', 'Pantheons of the World')).toMatchObject({
      kind: 'ok',
      reward: 500,
    });
    expect(tx.categoryRewardClaim.create).toHaveBeenCalledWith({
      data: { userId: 'owner', category: 'Pantheons of the World', reward: 500 },
    });
  });
  it('pays a set whose last articles left Wikipedia before they got a card', async () => {
    tx.$queryRaw.mockResolvedValue([{ total: 260, available: 258, owned: 258 }] as never);
    expect(await claimCategoryReward('owner', 'Cheeseboard of the World')).toMatchObject({
      kind: 'ok',
    });
  });
  it('does not issue a reward for an empty category', async () => {
    tx.$queryRaw.mockResolvedValue([] as never);
    expect(await claimCategoryReward('owner', 'Pantheons of the World')).toEqual({
      kind: 'not_found',
    });
    expect(tx.user.update).not.toHaveBeenCalled();
  });
});
