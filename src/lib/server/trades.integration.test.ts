/** Opt-in: point TRADES_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { CARD_MOVED_NOTE } from '@/lib/trades';
import { cardsFriendsWant, friendsWantCount, friendsWishing } from './friends-want';
import { counterTrade, createTrade, getPublicInventory, respondTrade } from './trades';

vi.mock('server-only', () => ({}));

const PURSE = 1_000;
const PLAYERS = ['ann', 'ben', 'cat'] as const;
type Player = (typeof PLAYERS)[number];

describe.skipIf(!process.env.TRADES_TEST_DATABASE_URL)('trades with real PostgreSQL', () => {
  const tag = randomUUID().slice(0, 8);
  const ids: Record<string, string> = {};
  const copies: Record<string, string> = {};
  const id = (name: string) => ids[name]!;
  const copy = (name: Player) => copies[name]!;
  let cardId = '';

  const offer = (
    from: Player,
    to: Player,
    {
      give = [copy(from)],
      take = [copy(to)],
      senderCoins = 0,
      receiverCoins = 0,
    }: { give?: string[]; take?: string[]; senderCoins?: number; receiverCoins?: number } = {},
  ) =>
    createTrade(id(from), {
      receiverId: id(to),
      senderCardIds: give,
      receiverCardIds: take,
      senderCoins,
      receiverCoins,
      senderNote: null,
    });
  const offered = async (...args: Parameters<typeof offer>) => {
    const made = await offer(...args);
    if (made.kind !== 'ok') throw new Error(made.kind);
    return made.trade.id;
  };
  const ownerOf = async (name: Player) => {
    const row = await prisma.userCard.findUniqueOrThrow({ where: { id: copy(name) } });
    return PLAYERS.find((player) => id(player) === row.userId);
  };
  const coinsOf = async (name: Player) =>
    (await prisma.user.findUniqueOrThrow({ where: { id: id(name) } })).coins;
  const statusOf = async (tradeId: string) =>
    (await prisma.trade.findUniqueOrThrow({ where: { id: tradeId } })).status;
  const purses = () => Promise.all(PLAYERS.map(coinsOf));

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TRADES_TEST_DATABASE_URL;
    for (const name of [...PLAYERS, 'house']) {
      const user = await prisma.user.create({
        data: {
          username: `${name}${tag}`,
          email: `${tag}-${name}@example.invalid`,
          emailVerifiedAt: new Date(),
          isHouse: name === 'house',
          // Old enough for the limits on recent accounts not to apply.
          createdAt: new Date(Date.now() - 90 * 86_400_000),
        },
        select: { id: true },
      });
      ids[name] = user.id;
    }
    const title = `Trade ${tag}`;
    const card = await prisma.card.create({
      data: { wikiTitle: title, displayTitle: title, snippet: 'x', rarity: 'RARE' },
      select: { id: true },
    });
    cardId = card.id;
  });

  beforeEach(async () => {
    await prisma.trade.deleteMany({ where: { senderId: { in: Object.values(ids) } } });
    await prisma.userCard.deleteMany({ where: { cardId } });
    await prisma.friendship.deleteMany({ where: { requesterId: { in: Object.values(ids) } } });
    await prisma.user.updateMany({
      where: { id: { in: Object.values(ids) } },
      data: { coins: PURSE },
    });
    for (const name of PLAYERS) {
      const made = await prisma.userCard.create({
        data: { userId: id(name), cardId, tags: ['mine'] },
        select: { id: true },
      });
      copies[name] = made.id;
    }
    await prisma.friendship.createMany({
      data: [
        ['ann', 'ben'],
        ['cat', 'ann'],
        ['ben', 'cat'],
      ].map(([from, to]) => ({
        requesterId: id(from!),
        addresseeId: id(to!),
        status: 'ACCEPTED' as const,
      })),
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
    await prisma.card.deleteMany({ where: { id: cardId } });
    await prisma.$disconnect();
  });

  it('swaps the cards and the coins in one go, and leaves the old labels behind', async () => {
    const trade = await offered('ann', 'ben', { senderCoins: 100, receiverCoins: 30 });
    expect(await purses()).toEqual([PURSE, PURSE, PURSE]);
    expect(await respondTrade(id('ben'), trade, 'ACCEPT')).toMatchObject({
      kind: 'ok',
      status: 'ACCEPTED',
    });
    expect([await ownerOf('ann'), await ownerOf('ben')]).toEqual(['ben', 'ann']);
    expect(await purses()).toEqual([PURSE - 70, PURSE + 70, PURSE]);
    const moved = await prisma.userCard.findUniqueOrThrow({ where: { id: copy('ann') } });
    expect(moved.tags).toEqual([]);
    expect(await respondTrade(id('ben'), trade, 'ACCEPT')).toEqual({ kind: 'not_pending' });
    expect(await purses()).toEqual([PURSE - 70, PURSE + 70, PURSE]);
  });

  it('only the player asked accepts or refuses, and only the sender takes it back', async () => {
    const trade = await offered('ann', 'ben');
    for (const [who, action] of [
      ['ann', 'ACCEPT'],
      ['cat', 'ACCEPT'],
      ['ann', 'REJECT'],
      ['cat', 'REJECT'],
      ['ben', 'CANCEL'],
      ['cat', 'CANCEL'],
    ] as const) {
      expect((await respondTrade(id(who), trade, action)).kind, `${who} ${action}`).toBe(
        'forbidden',
      );
    }
    expect(await statusOf(trade)).toBe('PENDING');
    expect(await ownerOf('ann')).toBe('ann');
  });

  it('refuses offers to yourself, to the house, to a stranger, or twice the same', async () => {
    expect(await offer('ann', 'ann')).toEqual({ kind: 'self_trade' });
    await prisma.friendship.create({
      data: { requesterId: id('ann'), addresseeId: id('house'), status: 'ACCEPTED' },
    });
    expect(
      await createTrade(id('ann'), {
        receiverId: id('house'),
        senderCardIds: [copy('ann')],
        receiverCardIds: [],
        senderCoins: 0,
        receiverCoins: 0,
        senderNote: null,
      }),
    ).toEqual({ kind: 'receiver_not_found' });
    await offered('ann', 'ben');
    expect((await offer('ann', 'ben')).kind).toBe('already_offered');
    await prisma.friendship.deleteMany({ where: { requesterId: id('ben') } });
    expect((await offer('ben', 'cat')).kind).toBe('not_friends');
  });

  it('lets a player offer their last coin, not one more', async () => {
    expect((await offer('ann', 'ben', { senderCoins: PURSE + 1 })).kind).toBe('insufficient_funds');
    const trade = await offered('ann', 'ben', { senderCoins: 200 });
    await prisma.user.update({ where: { id: id('ann') }, data: { coins: 200 } });
    expect((await respondTrade(id('ben'), trade, 'ACCEPT')).kind).toBe('ok');
    expect(await purses()).toEqual([0, PURSE + 200, PURSE]);
  });

  it('moves nothing when the coins are gone by the time it is accepted', async () => {
    for (const [side, poor, coins] of [
      ['SENDER', 'ann', { senderCoins: 50 }],
      ['RECEIVER', 'ben', { receiverCoins: 50 }],
    ] as const) {
      const trade = await offered('ann', 'ben', coins);
      await prisma.user.update({ where: { id: id(poor) }, data: { coins: 49 } });
      const before = await purses();
      expect(await respondTrade(id('ben'), trade, 'ACCEPT')).toEqual({
        kind: 'insufficient_funds',
        side,
      });
      expect([await ownerOf('ann'), await ownerOf('ben')]).toEqual(['ann', 'ben']);
      expect(await purses()).toEqual(before);
      expect(await statusOf(trade)).toBe('PENDING');
      await prisma.user.update({ where: { id: id(poor) }, data: { coins: PURSE } });
    }
  });

  it('never moves a favorite or a card at auction, offered or already on the table', async () => {
    const trade = await offered('ann', 'ben');
    for (const [data, kind] of [
      [{ isFavorite: true }, 'favorite'],
      [{ inAuction: true }, 'stale'],
    ] as const) {
      await prisma.userCard.update({ where: { id: copy('ben') }, data });
      expect((await offer('cat', 'ben')).kind).toBe(kind === 'stale' ? 'locked' : kind);
      expect((await respondTrade(id('ben'), trade, 'ACCEPT')).kind).toBe(kind);
      expect([await ownerOf('ann'), await ownerOf('ben')]).toEqual(['ann', 'ben']);
      await prisma.userCard.update({
        where: { id: copy('ben') },
        data: { isFavorite: false, inAuction: false },
      });
    }
  });

  it('gives one card to one player when two offers for it are accepted at once', async () => {
    // Ben's card is asked by Ann and by Cat, and Ben presses Accept on both.
    const [fromAnn, fromCat] = [await offered('ann', 'ben'), await offered('cat', 'ben')];
    const answers = await Promise.all([
      respondTrade(id('ben'), fromAnn, 'ACCEPT'),
      respondTrade(id('ben'), fromCat, 'ACCEPT'),
    ]);
    expect(answers.filter((answer) => answer.kind === 'ok')).toHaveLength(1);
    const winner = answers[0]!.kind === 'ok' ? 'ann' : 'cat';
    const loser = winner === 'ann' ? 'cat' : 'ann';
    expect(await ownerOf('ben')).toBe(winner);
    expect(await ownerOf(winner)).toBe('ben');
    expect(await ownerOf(loser)).toBe(loser);
    const lost = await prisma.trade.findUniqueOrThrow({
      where: { id: winner === 'ann' ? fromCat : fromAnn },
    });
    expect(lost).toMatchObject({ status: 'CANCELLED', receiverNote: CARD_MOVED_NOTE });
  });

  it('settles once when it is accepted and taken back at the same moment', async () => {
    for (let round = 0; round < 5; round += 1) {
      const trade = await offered('ann', 'ben', {
        give: [],
        take: [],
        senderCoins: 10,
        receiverCoins: 10 + round,
      });
      const before = await purses();
      const [accepted, cancelled] = await Promise.all([
        respondTrade(id('ben'), trade, 'ACCEPT'),
        respondTrade(id('ann'), trade, 'CANCEL'),
      ]);
      expect([accepted.kind, cancelled.kind].sort()).toEqual(['not_pending', 'ok']);
      const after = await purses();
      const swing = accepted.kind === 'ok' ? round : 0;
      expect(after).toEqual([before[0]! + swing, before[1]! - swing, before[2]]);
    }
  });

  it('keeps the first offer open when the counter-offer cannot be made', async () => {
    const trade = await offered('ann', 'ben');
    const ask = (senderCoins: number) =>
      counterTrade(id('ben'), trade, {
        receiverId: id('ann'),
        senderCardIds: [copy('ben')],
        receiverCardIds: [copy('ann')],
        senderCoins,
        receiverCoins: 0,
        senderNote: null,
      });
    expect((await ask(PURSE + 1)).kind).toBe('insufficient_funds');
    expect(await statusOf(trade)).toBe('PENDING');
    expect((await ask(25)).kind).toBe('ok');
    expect(await statusOf(trade)).toBe('REJECTED');
  });

  it("lists only the cards of a friend that are on the reader's wishlist", async () => {
    const title = `Wished ${tag}`;
    const wished = await prisma.card.create({
      data: { wikiTitle: title, displayTitle: title, snippet: 'x', rarity: 'RARE' },
      select: { id: true },
    });
    try {
      await prisma.userCard.create({ data: { userId: id('ben'), cardId: wished.id } });
      const listed = async () =>
        (await getPublicInventory(id('ben'), { wishedBy: id('ann') })).cards.map((c) => c.card.id);
      expect(await listed()).toEqual([]);
      await prisma.profileWishlist.create({
        data: { userId: id('ann'), cardId: wished.id, wikiTitle: title },
      });
      expect(await listed()).toEqual([wished.id]);
      // Ben's friends want it; nobody Ann is friends with wishes for a card she owns.
      expect(await friendsWantCount(id('ben'))).toBe(1);
      expect(await friendsWantCount(id('ann'))).toBe(0);
      expect(await cardsFriendsWant(id('ben'))).toEqual([wished.id]);
      expect((await friendsWishing(id('ben'), [wished.id])).get(wished.id)?.[0]).toMatch(/^ann/);
      expect((await friendsWishing(id('ann'), [wished.id])).size).toBe(0);
      // The wish stays listed once Ann has the card, and nobody offers it to her any more.
      await prisma.userCard.create({ data: { userId: id('ann'), cardId: wished.id } });
      expect(await friendsWantCount(id('ben'))).toBe(0);
      expect(await cardsFriendsWant(id('ben'))).toEqual([]);
    } finally {
      await prisma.card.delete({ where: { id: wished.id } });
    }
  });

  it('lists only the cards of a friend the reader has no copy of', async () => {
    const title = `Only ben ${tag}`;
    const own = await prisma.card.create({
      data: { wikiTitle: title, displayTitle: title, snippet: 'x', rarity: 'RARE' },
      select: { id: true },
    });
    try {
      // Two copies: one tile on his profile, two to pick from in the trade window.
      await prisma.userCard.createMany({
        data: [own.id, own.id].map((one) => ({ userId: id('ben'), cardId: one })),
      });
      const listed = async (query: Parameters<typeof getPublicInventory>[1]) => {
        const seen = await getPublicInventory(id('ben'), query);
        return [seen.cards.length, seen.pileTotal ?? seen.totalCount];
      };
      expect(await listed({})).toEqual([3, 3]);
      expect(await listed({ missingFrom: id('ann') })).toEqual([2, 2]);
      expect(await listed({ missingFrom: id('ann'), piles: true })).toEqual([1, 1]);
      expect(await listed({ missingFrom: id('ann'), rarity: 'LEGENDARY' })).toEqual([0, 0]);
      await prisma.userCard.create({ data: { userId: id('ann'), cardId: own.id } });
      expect(await listed({ missingFrom: id('ann') })).toEqual([0, 0]);
    } finally {
      await prisma.card.delete({ where: { id: own.id } });
    }
  });
});
