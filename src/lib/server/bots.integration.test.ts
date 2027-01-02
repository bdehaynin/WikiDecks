/**
 * Opt-in: point BOTS_TEST_DATABASE_URL at an isolated disposable database without any bot in
 * it. A round works on every lot and every bot there is.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { BOT_COIN_CEILING, BOT_COIN_FLOOR, BOT_MAX_LISTINGS } from '@/lib/bots';
import { prisma } from '@/lib/prisma';
import { RARITY_TIERS } from '@/lib/scoring';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/bot-names', () => ({
  BOT_ROSTER: ['QuietHeron', 'MapleOrbit', 'TinyLantern', 'RiverPixel', 'NorthFable', 'PaperComet'],
}));
// Never a real notification, and never a call to Wikipedia for a question.
vi.mock('./web-push', () => ({ pushPublicKey: () => null, sendWebPush: vi.fn() }));
vi.mock('@/lib/wikipedia', async (original) => ({
  ...(await original<object>()),
  getArticlePlainText: async () => '',
}));
vi.mock('./trending', () => ({ trendingTitleKeys: async () => new Set() }));

import {
  runDailyBotMarket,
  runDailyBotTick,
  runBotActivity,
  playBotBattle,
  startQuickMatch,
} from './bots';
import { battleAction } from './wiki-battles';

describe.skipIf(!process.env.BOTS_TEST_DATABASE_URL)('bots with real PostgreSQL', () => {
  const tag = randomUUID().slice(0, 8);
  const day = new Date();
  const later = (minutes: number) => new Date(day.getTime() + minutes * 60_000);
  const cardIds: string[] = [];
  const playerIds: string[] = [];
  let found = 0;

  const player = async (name: string, coins: number) => {
    const { id } = await prisma.user.create({
      data: { username: `${name}${tag}`, email: `${name}-${tag}@example.invalid`, coins },
      select: { id: true },
    });
    playerIds.push(id);
    return id;
  };
  const botBids = (auctionId: string) =>
    prisma.bid.count({ where: { auctionId, bidder: { isBot: true } } });

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.BOTS_TEST_DATABASE_URL;
    found = await prisma.user.count({ where: { isBot: true } });
    if (found > 0) throw new Error('This database has bots: point the test at an empty one.');
    vi.stubEnv('BOTS_ENABLED', '1');
    for (const rarity of RARITY_TIERS) {
      for (let n = 0; n < 12; n += 1) {
        const { id } = await prisma.card.create({
          data: {
            wikiTitle: `Bots ${tag} ${rarity} ${n}`,
            displayTitle: `Bots ${rarity} ${n}`,
            snippet: 'x',
            rarity,
            atk: 50,
            def: 50,
            imageUrl: 'https://upload.wikimedia.org/x.jpg',
          },
          select: { id: true },
        });
        cardIds.push(id);
      }
    }
    await prisma.triviaQuestion.createMany({
      data: cardIds.flatMap((cardId) =>
        Array.from({ length: 12 }, (_, n) => ({
          cardId,
          question: `Question ${n} about ${cardId}?`,
          options: ['a', 'b', 'c', 'd'],
          correctIndex: n % 4,
          explanation: 'x',
        })),
      ),
    });
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (found === 0) {
      await prisma.user.deleteMany({ where: { OR: [{ isBot: true }, { id: { in: playerIds } }] } });
      await prisma.card.deleteMany({ where: { id: { in: cardIds } } });
      await prisma.$executeRaw`DELETE FROM bot_ticks`;
    }
    await prisma.$disconnect();
  }, 60_000);

  it('creates the missing bots once, with cards to sell', async () => {
    expect((await runDailyBotMarket(day)).created).toBe(6);
    expect((await runDailyBotMarket(later(1))).skipped).toBe('already_ran');
    const bots = await prisma.user.findMany({
      where: { isBot: true },
      select: { avatarCardId: true, _count: { select: { collection: true } } },
    });
    expect(bots).toHaveLength(6);
    for (const bot of bots) {
      expect(bot._count.collection).toBeGreaterThan(0);
      expect(bot.avatarCardId).not.toBeNull();
    }
  }, 60_000);

  it('lists and bids, but never on a lot a player has bid on or is selling', async () => {
    const buyer = await player('buyer', 1_000);
    const seller = await player('seller', 0);
    const lotOf = async (sellerId: string) => {
      const copy = await prisma.userCard.create({
        data: { userId: sellerId, cardId: cardIds[0]!, acquiredAt: day, inAuction: true },
        select: { id: true },
      });
      return prisma.auction.create({
        data: {
          userCardId: copy.id,
          cardId: cardIds[0]!,
          sellerId,
          startingBid: 1,
          currentBid: 0,
          expiresAt: later(60 * 48),
        },
        select: { id: true },
      });
    };
    const fromPlayer = await lotOf(seller);
    const bot = await prisma.user.findFirstOrThrow({ where: { isBot: true } });
    const wanted = await lotOf(bot.id);
    await prisma.auction.update({
      where: { id: wanted.id },
      data: { currentBid: 1, highestBidderId: buyer },
    });
    await prisma.bid.create({ data: { auctionId: wanted.id, bidderId: buyer, amount: 1 } });

    const rounds = [];
    for (const minutes of [5, 10, 15, 20]) rounds.push(await runBotActivity(later(minutes)));
    expect((await runBotActivity(later(21))).skipped).toBe('too_soon');
    expect(rounds.reduce((sum, round) => sum + round.listed, 0)).toBeGreaterThan(0);
    expect(rounds.reduce((sum, round) => sum + round.bids, 0)).toBeGreaterThan(0);
    expect(await botBids(wanted.id)).toBe(0);
    expect(await botBids(fromPlayer.id)).toBe(0);

    const open = await prisma.auction.groupBy({
      by: ['sellerId'],
      where: { status: 'ACTIVE', seller: { isBot: true }, id: { not: wanted.id } },
      _count: true,
    });
    for (const row of open) expect(row._count).toBeLessThanOrEqual(BOT_MAX_LISTINGS);
  }, 60_000);

  it('keeps every purse between its floor and its ceiling, once a day', async () => {
    const [poor, rich] = await prisma.user.findMany({ where: { isBot: true }, take: 2 });
    const player = await prisma.user.findFirstOrThrow({ where: { id: playerIds[0] } });
    await prisma.user.update({ where: { id: poor!.id }, data: { coins: 3 } });
    await prisma.user.update({ where: { id: rich!.id }, data: { coins: 90_000 } });
    expect((await runDailyBotTick(day)).skipped).toBeNull();
    const coins = async (id: string) =>
      (await prisma.user.findUniqueOrThrow({ where: { id } })).coins;
    expect(await coins(poor!.id)).toBe(BOT_COIN_FLOOR);
    expect(await coins(rich!.id)).toBe(BOT_COIN_CEILING);
    expect(await coins(player.id)).toBe(player.coins);
    expect((await runDailyBotTick(later(2))).skipped).toBe('already_ran');
  });

  it('plays a whole battle between two bots, which pays nobody', async () => {
    const purses = () =>
      prisma.user.findMany({
        where: { isBot: true },
        orderBy: { id: 'asc' },
        select: { id: true, coins: true },
      });
    const before = await purses();
    expect(await playBotBattle()).toBe(1);
    expect(await purses()).toEqual(before);
  }, 60_000);

  it('goes back to a quick match left before choosing a deck', async () => {
    const me = await player('quick', 0);
    const copies = [];
    for (const cardId of cardIds.slice(0, 6)) {
      copies.push(await prisma.userCard.create({ data: { userId: me, cardId, acquiredAt: day } }));
    }
    const ids = copies.map((copy) => copy.id);
    const first = await startQuickMatch(me);
    expect(await startQuickMatch(me)).toEqual(first);
    await battleAction(first.id, me, { action: 'submit_deck', cardIds: ids.slice(0, 3) });
    expect(await startQuickMatch(me)).not.toEqual(first);
  }, 60_000);

  it('does nothing once the owner has switched bots off', async () => {
    vi.stubEnv('BOTS_ENABLED', '0');
    const lots = await prisma.auction.count();
    expect((await runDailyBotMarket(later(60 * 24 * 2))).skipped).toBe('disabled');
    expect((await runDailyBotTick(later(60 * 24 * 2))).skipped).toBe('disabled');
    expect((await runBotActivity(later(60 * 24 * 2))).skipped).toBe('disabled');
    expect(await playBotBattle()).toBe(0);
    expect(await prisma.auction.count()).toBe(lots);
    vi.stubEnv('BOTS_ENABLED', '1');
  });
});
