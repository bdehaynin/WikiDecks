/** Opt-in: point FAIR_PLAY_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { botCardValue, botFairPrice } from '@/lib/bots';
import { prisma } from '@/lib/prisma';
import { placeBid, settleDueAuctions } from './auctions';
import { createTrade, listTradeHistory, respondTrade } from './trades';
import { arrangedTransfers } from './transfers';
import { battleAction } from './wiki-battles';

vi.mock('server-only', () => ({}));
vi.mock('./email', () => ({ sendEmail: vi.fn() }));
vi.mock('./web-push', () => ({ sendWebPush: vi.fn() }));

const DAY_MS = 86_400_000;

describe.skipIf(!process.env.FAIR_PLAY_TEST_DATABASE_URL)('fair play with real PostgreSQL', () => {
  const tag = randomUUID().slice(0, 8);
  const ids: Record<string, string> = {};
  const id = (name: string) => ids[name]!;
  const cards: Record<string, string> = {};
  const coinsOf = async (name: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { id: id(name) } })).coins;
  const copy = async (owner: string, rarity: 'COMMON' | 'LEGENDARY') =>
    (
      await prisma.userCard.create({
        data: { userId: id(owner), cardId: cards[rarity]! },
        select: { id: true },
      })
    ).id;
  const offer = (receiver: string, senderCoins: number, senderCardIds: string[] = []) => ({
    receiverId: id(receiver),
    senderCardIds,
    receiverCardIds: [],
    senderNote: null,
    senderCoins,
    receiverCoins: 0,
  });

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.FAIR_PLAY_TEST_DATABASE_URL;
    for (const name of [
      'main',
      'old1',
      'old2',
      'old3',
      'new1',
      'friend',
      'rival',
      'giver',
      'taker',
    ]) {
      const user = await prisma.user.create({
        data: {
          username: `${name}${tag}`,
          email: `${tag}-${name}@example.invalid`,
          emailVerifiedAt: new Date(),
          coins: 20_000,
          createdAt: new Date(Date.now() - (name.startsWith('new') ? 1 : 40) * DAY_MS),
        },
        select: { id: true },
      });
      ids[name] = user.id;
    }
    for (const name of ['old1', 'old2', 'old3', 'new1']) {
      await prisma.friendship.create({
        data: { requesterId: id(name), addresseeId: id('main'), status: 'ACCEPTED' },
      });
    }
    await prisma.friendship.create({
      data: { requesterId: id('giver'), addresseeId: id('taker'), status: 'ACCEPTED' },
    });
    for (const rarity of ['COMMON', 'LEGENDARY'] as const) {
      const title = `${rarity} ${tag}`;
      // A card's own price follows from its id, and two cheap Legendaries fit in a day's gifts.
      let cardId: string;
      do cardId = randomUUID();
      while (botCardValue(rarity, cardId) < botFairPrice(rarity));
      const card = await prisma.card.create({
        data: { id: cardId, wikiTitle: title, displayTitle: title, snippet: 'x', rarity },
        select: { id: true },
      });
      cards[rarity] = card.id;
    }
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
    await prisma.card.deleteMany({ where: { id: { in: Object.values(cards) } } });
    await prisma.$disconnect();
  });

  it('keeps a new account to small gifts, and swaps free', async () => {
    expect(await createTrade(id('new1'), offer('main', 201))).toMatchObject({ kind: 'gift_limit' });
    const legendary = await copy('new1', 'LEGENDARY');
    expect(await createTrade(id('new1'), offer('main', 0, [legendary]))).toMatchObject({
      kind: 'gift_limit',
    });
    const swap = await createTrade(id('new1'), {
      ...offer('main', 0, [legendary]),
      receiverCardIds: [await copy('main', 'LEGENDARY')],
    });
    expect(swap.kind).toBe('ok');
  });

  it('gives one player 1,000 a day at most, even when offers are accepted together', async () => {
    const before = await coinsOf('main');
    const offers = await Promise.all(
      ['old1', 'old2', 'old3'].map((name) => createTrade(id(name), offer('main', 600))),
    );
    const tradeIds = offers.map((result) => (result.kind === 'ok' ? result.trade.id : ''));
    const answers = await Promise.all(
      tradeIds.map((tradeId) => respondTrade(id('main'), tradeId, 'ACCEPT')),
    );
    expect(answers.map((answer) => answer.kind).sort()).toEqual(['gift_limit', 'gift_limit', 'ok']);
    expect(await coinsOf('main')).toBe(before + 600);
    // What was refused still waits: it can be accepted tomorrow.
    expect(await prisma.trade.count({ where: { id: { in: tradeIds }, status: 'PENDING' } })).toBe(
      2,
    );
  });

  const battle = (challenger: string, opponent: string, attacked = true) => {
    const fighter = (name: string) => ({
      id: id(name),
      username: name,
      deck: [],
      hp: 100,
      maxHp: 100,
      used: [],
    });
    const card = { id: cards.COMMON!, copyId: 'copy', title: 'Card', snippet: 'x' };
    return prisma.wikiBattle.create({
      data: {
        challengerId: id(challenger),
        opponentId: id(opponent),
        status: 'active',
        expiresAt: new Date(Date.now() + DAY_MS),
        state: {
          players: [fighter(challenger), fighter(opponent)],
          turnUserId: id(challenger),
          quizzes: {},
          pending: null,
          history: attacked
            ? [{ attackerId: id(challenger), defenderId: id(opponent), card, damage: 10 }]
            : [],
          winnerId: null,
          reason: null,
        },
      },
      select: { id: true },
    });
  };

  it('pays three battles a day between two players, then a quarter, then nothing', async () => {
    const paid: number[] = [];
    for (let n = 0; n < 8; n += 1) {
      // Who challenges makes no difference: it is the same pair.
      const { id: battleId } =
        n % 2 ? await battle('friend', 'main') : await battle('main', 'friend');
      const before = await coinsOf('main');
      await battleAction(battleId, id('friend'), { action: 'forfeit' });
      paid.push((await coinsOf('main')) - before);
      const stored = await prisma.wikiBattle.findUniqueOrThrow({ where: { id: battleId } });
      expect(stored.scoredWinnerId).toBe(n < 3 ? id('main') : null);
    }
    expect(paid).toEqual([50, 50, 50, 13, 13, 13, 0, 0]);
  });

  it('counts battles that finish at the same moment one after the other', async () => {
    const open = await Promise.all(Array.from({ length: 5 }, () => battle('old1', 'old2')));
    const before = await coinsOf('old1');
    await Promise.all(
      open.map((entry) => battleAction(entry.id, id('old2'), { action: 'forfeit' })),
    );
    expect(await coinsOf('old1')).toBe(before + 3 * 50 + 2 * 13);
  });

  it('does everything once when a request is repeated', async () => {
    const { id: battleId } = await battle('old1', 'old3');
    const before = await coinsOf('old1');
    await Promise.allSettled(
      [1, 2, 3].map(() => battleAction(battleId, id('old3'), { action: 'forfeit' })),
    );
    expect(await coinsOf('old1')).toBe(before + 50);

    // One copy and 100 coins offered to two players, each of whom accepts twice.
    const card = await copy('main', 'COMMON');
    const offers = await Promise.all(
      ['old2', 'old3'].map((name) => createTrade(id('main'), offer(name, 100, [card]))),
    );
    const mainBefore = await coinsOf('main');
    const answers = await Promise.allSettled(
      offers.flatMap((result, n) => {
        const tradeId = result.kind === 'ok' ? result.trade.id : '';
        const receiver = id(n === 0 ? 'old2' : 'old3');
        return [1, 2].map(() => respondTrade(receiver, tradeId, 'ACCEPT'));
      }),
    );
    expect(
      answers.filter((answer) => answer.status === 'fulfilled' && answer.value.kind === 'ok'),
    ).toHaveLength(1);
    expect(await coinsOf('main')).toBe(mainBefore - 100);
    const owner = await prisma.userCard.findUniqueOrThrow({ where: { id: card } });
    expect([id('old2'), id('old3')]).toContain(owner.userId);
  });

  it('sells a card once when bids and the closing arrive together', async () => {
    const userCardId = await copy('old1', 'LEGENDARY');
    const lot = await prisma.auction.create({
      data: {
        userCardId,
        cardId: cards.LEGENDARY!,
        sellerId: id('old1'),
        startingBid: 1,
        expiresAt: new Date(Date.now() + DAY_MS),
      },
      select: { id: true },
    });
    const names = ['old1', 'old2', 'old3'];
    const total = async () => {
      const all = await Promise.all(names.map(coinsOf));
      return all.reduce((sum, coins) => sum + coins, 0);
    };
    const before = await total();
    const bids = await Promise.allSettled([
      placeBid(lot.id, id('old2'), 100),
      placeBid(lot.id, id('old2'), 100),
      placeBid(lot.id, id('old3'), 100),
    ]);
    expect(bids.filter((bid) => bid.status === 'fulfilled' && bid.value.kind === 'ok').length).toBe(
      1,
    );
    expect(await total()).toBe(before - 100);
    await prisma.auction.update({ where: { id: lot.id }, data: { expiresAt: new Date(0) } });
    await Promise.allSettled([1, 2, 3].map(() => settleDueAuctions(new Date())));
    // The bid is paid out once, less the 5% fee, and the card has one new owner.
    expect(await total()).toBe(before - 5);
    const sold = await prisma.auction.findUniqueOrThrow({ where: { id: lot.id } });
    const card = await prisma.userCard.findUniqueOrThrow({ where: { id: userCardId } });
    expect(sold.status).toBe('COMPLETED');
    expect(card.userId).toBe(sold.highestBidderId);
  });

  it('counts one sale a week between two players, and caps a new account’s bids', async () => {
    const sell = async (price: number) => {
      const userCardId = await copy('friend', 'COMMON');
      const lot = await prisma.auction.create({
        data: {
          userCardId,
          cardId: cards.COMMON!,
          sellerId: id('friend'),
          startingBid: 1,
          expiresAt: new Date(Date.now() + DAY_MS),
        },
        select: { id: true },
      });
      expect(await placeBid(lot.id, id('new1'), 101)).toEqual({ kind: 'over_limit', limit: 100 });
      expect(await placeBid(lot.id, id('rival'), price)).toMatchObject({ kind: 'ok' });
      await prisma.auction.update({ where: { id: lot.id }, data: { expiresAt: new Date(0) } });
      await settleDueAuctions(new Date());
      expect((await prisma.auction.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe(
        'COMPLETED',
      );
    };
    const before = await coinsOf('friend');
    for (const price of [8, 8, 5_000]) await sell(price);
    // The seller keeps every coin but the 5% fee (none under 20 coins); only the first sale tells the market a price.
    expect(await coinsOf('friend')).toBe(before + 5_016 - 250);
    const prices = await prisma.marketSale.findMany({ where: { cardId: cards.COMMON! } });
    expect(prices.map((sale) => sale.price)).toEqual([8]);
  });

  it('remembers a gift and a sale once the card has been recycled', async () => {
    const give = async () =>
      createTrade(id('giver'), offer('taker', 0, [await copy('giver', 'LEGENDARY')]));
    const gift = await give();
    const tradeId = gift.kind === 'ok' ? gift.trade.id : '';
    expect((await respondTrade(id('taker'), tradeId, 'ACCEPT')).kind).toBe('ok');
    const received = await prisma.userCard.findFirstOrThrow({
      where: { userId: id('taker') },
      select: { id: true },
    });
    const lot = await prisma.auction.create({
      data: {
        userCardId: received.id,
        cardId: cards.LEGENDARY!,
        sellerId: id('giver'),
        highestBidderId: id('taker'),
        startingBid: 1,
        currentBid: 1,
        status: 'COMPLETED',
        expiresAt: new Date(0),
      },
      select: { id: true },
    });
    await prisma.userCard.delete({ where: { id: received.id } });

    // The day's gift still counts, so a second Legendary waits for tomorrow.
    expect((await give()).kind).toBe('gift_limit');
    const { history } = await listTradeHistory(id('taker'));
    expect(history.map((trade) => trade.offeredCards.map((slot) => slot.card.id))).toEqual([
      [cards.LEGENDARY],
    ]);
    expect(await prisma.auction.findUniqueOrThrow({ where: { id: lot.id } })).toMatchObject({
      userCardId: null,
      cardId: cards.LEGENDARY,
    });
  });

  it('shows the owner what looks arranged', async () => {
    const signals = await arrangedTransfers();
    const mine = signals.find(
      ({ players }) =>
        players.length === 2 &&
        players.every((player) => [id('friend'), id('rival')].includes(player.id)),
    );
    expect(mine?.reasons).toEqual([
      '3 auctions sold to each other',
      'A card sold for 5,000 WikiCoins, far above its usual price',
    ]);
  });
});
