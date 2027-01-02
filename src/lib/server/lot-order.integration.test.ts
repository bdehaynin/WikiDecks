/** Opt-in: point LOTS_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { minNextBid } from '@/lib/auctions';
import { prisma } from '@/lib/prisma';
import { lotPage, type LotPage } from './lot-order';

vi.mock('server-only', () => ({}));

describe.skipIf(!process.env.LOTS_TEST_DATABASE_URL)('lot order with real PostgreSQL', () => {
  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `${name}-${tag}`;
  const seller = id('seller');
  /** One seller's lots only: other tests may have some in the same database. */
  const read = async (page: Partial<LotPage> = {}) => {
    const { ids, hasMore } = await lotPage({
      sellerId: seller,
      priceRange: { minPrice: null, maxPrice: null },
      sort: 'ending',
      offset: 0,
      limit: 10,
      ...page,
    });
    return ids.map((one) => one.replace(`-${tag}`, '')).join(' ') + (hasMore ? ' +' : '');
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.LOTS_TEST_DATABASE_URL;
    await prisma.user.create({
      data: { id: seller, username: seller, email: `${tag}@example.invalid` },
    });
    const lot = async (
      name: string,
      [startingBid, currentBid]: [number, number],
      [listedAgo, endsIn]: [number, number],
      rarity: 'COMMON' | 'RARE' = 'COMMON',
      status: 'ACTIVE' | 'SOLD' = 'ACTIVE',
    ) => {
      await prisma.card.create({
        data: {
          id: id(`card-${name}`),
          wikiTitle: id(name),
          displayTitle: name,
          snippet: '',
          rarity,
        },
      });
      await prisma.auction.create({
        data: {
          id: id(name),
          cardId: id(`card-${name}`),
          sellerId: seller,
          startingBid,
          currentBid,
          status,
          createdAt: new Date(Date.now() - listedAgo * 60_000),
          expiresAt: new Date(Date.now() + endsIn * 60_000),
        },
      });
    };
    await lot('cheap', [10, 0], [5, 30]);
    // A low starting price does not make it cheap once somebody has bid.
    await lot('bid', [10, 300], [9, 20], 'RARE');
    await lot('dear', [500, 0], [1, 40]);
    await lot('late', [300, 0], [7, 50], 'RARE');
    await lot('over', [20, 0], [99, -5]);
    await lot('sold', [30, 60], [200, -100], 'COMMON', 'SOLD');
  });

  afterAll(async () => {
    await prisma.auction.deleteMany({ where: { sellerId: seller } });
    await prisma.card.deleteMany({ where: { id: { endsWith: tag } } });
    await prisma.user.delete({ where: { id: seller } });
  });

  it('orders by end, by price with ties on the end, and by listing', async () => {
    expect(await read()).toBe('over bid cheap dear late');
    expect(await read({ sort: 'lowest' })).toBe('cheap over bid late dear');
    expect(await read({ sort: 'highest' })).toBe('dear bid late over cheap');
    expect(await read({ sort: 'recent' })).toBe('dear cheap late bid over');
    expect(await read({ pastSales: true })).toBe('sold');
  });

  it('pages, and says when more follow', async () => {
    expect(await read({ limit: 2 })).toBe('over bid +');
    expect(await read({ limit: 2, offset: 2 })).toBe('cheap dear +');
    expect(await read({ limit: 2, offset: 4 })).toBe('late');
  });

  it('keeps to the price range, the rarity and the cards asked for', async () => {
    expect(await read({ priceRange: { minPrice: 20, maxPrice: 300 } })).toBe('over bid late');
    expect(await read({ rarity: 'RARE' })).toBe('bid late');
    const cardIds = [id('card-late'), id('card-cheap')];
    expect(await read({ cardIds })).toBe('cheap late');
    expect(await read({ cardIds, bestFirst: true })).toBe('late cheap');
    expect(await read({ cardIds: [] })).toBe('');
  });

  it('keeps to the lots of others whose next bid the player can pay, dearest first', async () => {
    const within = (coins: number, playerId = 'somebody-else') => ({ within: { playerId, coins } });
    // 300 is the standing bid of "bid": the next one is 315.
    expect(minNextBid({ startingBid: 10, currentBid: 300 })).toBe(315);
    expect(await read({ sort: 'budget', ...within(314) })).toBe('late over cheap');
    expect(await read({ sort: 'budget', ...within(315) })).toBe('bid late over cheap');
    expect(await read({ sort: 'budget', ...within(9) })).toBe('');
    expect(await read({ sort: 'budget', ...within(999, seller) })).toBe('');
  });

  it('keeps to the cards a player wishes for, or has no copy of', async () => {
    const player = id('player');
    await prisma.user.create({
      data: { id: player, username: player, email: `p-${tag}@example.invalid` },
    });
    try {
      await prisma.profileWishlist.create({
        data: { userId: player, cardId: id('card-dear'), wikiTitle: id('dear') },
      });
      await prisma.userCard.create({ data: { userId: player, cardId: id('card-bid') } });
      expect(await read({ sort: 'wished', wishedBy: player })).toBe('dear');
      expect(await read({ sort: 'wished', wishedBy: seller })).toBe('');
      expect(await read({ sort: 'missing', missingFor: player })).toBe('over cheap dear late');
      expect(await read({ sort: 'missing', missingFor: seller })).toBe('');
      const snapshot = { snapshotId: tag, setTitle: 'Set', pageId: 1 };
      await prisma.collectionSetSnapshot.create({
        data: {
          id: tag,
          wikiDate: '20270101',
          eligibleArticles: 1,
          setCount: 1,
          membershipCount: 2,
          contentSha256: tag,
          definitions: {
            create: { title: 'Set', family: 'Test', memberCount: 20 },
          },
        },
      });
      await prisma.collectionSetMember.createMany({
        data: [
          { ...snapshot, wikiTitle: id('late') },
          { ...snapshot, pageId: 2, wikiTitle: id('bid') },
        ],
      });
      const before = await prisma.collectionSetState.findUnique({ where: { id: 1 } });
      const activate = (activeSnapshotId: string | null) =>
        prisma.collectionSetState.upsert({
          where: { id: 1 },
          create: { id: 1, activeSnapshotId },
          update: { activeSnapshotId },
        });
      try {
        await activate(tag);
        // "bid" is in the set too, but the player has it.
        expect(await read({ sort: 'sets', missingFor: player, inSets: true })).toBe('late');
      } finally {
        await activate(before?.activeSnapshotId ?? null);
        await prisma.collectionSetSnapshot.delete({ where: { id: tag } });
      }
      expect(await read({ sort: 'friends', soldBy: [seller] })).toBe('over bid cheap dear late');
      expect(await read({ sort: 'friends', soldBy: [player] })).toBe('');
      expect(await read({ sort: 'friends', soldBy: [] })).toBe('');
    } finally {
      await prisma.user.delete({ where: { id: player } });
    }
  });

  it('leaves a lot past its time off the open board', async () => {
    const open = await lotPage({
      cardIds: ['cheap', 'over'].map((name) => id(`card-${name}`)),
      priceRange: { minPrice: null, maxPrice: null },
      sort: 'ending',
      offset: 0,
      limit: 10,
    });
    expect(open.ids).toEqual([id('cheap')]);
  });

  it('offers the last unsold lot of each copy its seller still has', async () => {
    const copy = async (name: string, userId: string, isFavorite = false) => {
      await prisma.userCard.create({
        data: { id: id(`copy-${name}`), userId, cardId: id('card-cheap'), isFavorite },
      });
    };
    const other = id('other');
    await prisma.user.create({
      data: { id: other, username: other, email: `other-${tag}@example.invalid` },
    });
    await copy('kept', seller);
    await copy('starred', seller, true);
    await copy('gone', other);
    await copy('again', seller);
    const unsold = async (name: string, copyName: string, daysAgo: number, active = false) => {
      const at = new Date(Date.now() - daysAgo * 86_400_000);
      await prisma.auction.create({
        data: {
          id: id(name),
          cardId: id('card-cheap'),
          userCardId: id(`copy-${copyName}`),
          sellerId: seller,
          startingBid: 50,
          status: active ? 'ACTIVE' : 'EXPIRED',
          createdAt: at,
          updatedAt: at,
          expiresAt: new Date(at.getTime() + 60_000),
        },
      });
    };
    await unsold('first-try', 'kept', 9);
    await unsold('second-try', 'kept', 2);
    await unsold('star', 'starred', 1);
    await unsold('sold-since', 'gone', 1);
    await unsold('before', 'again', 3);
    await unsold('running', 'again', 0, true);
    await unsold('long-ago', 'kept', 40);
    try {
      expect(await read({ unsold: true })).toBe('second-try');
    } finally {
      await prisma.auction.deleteMany({
        where: { userCardId: { startsWith: 'copy-', endsWith: tag } },
      });
      await prisma.userCard.deleteMany({ where: { id: { endsWith: tag } } });
      await prisma.user.delete({ where: { id: other } });
    }
  });
});
