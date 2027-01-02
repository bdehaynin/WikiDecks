/** Opt-in: point AUCTIONS_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { minNextBid } from '@/lib/auctions';
import { prisma } from '@/lib/prisma';
import { limitsForUser } from '@/lib/pro';
import { cancelListing, createListing, placeBid, settleDueAuctions } from './auctions';

vi.mock('server-only', () => ({}));
vi.mock('./email', () => ({ sendEmail: vi.fn() }));
vi.mock('./web-push', () => ({ pushPublicKey: () => null, sendWebPush: vi.fn() }));

const PURSE = 10_000;
const BIDDERS = ['ann', 'ben', 'cat'] as const;
type Bidder = (typeof BIDDERS)[number];

describe.skipIf(!process.env.AUCTIONS_TEST_DATABASE_URL)('auctions with real PostgreSQL', () => {
  const tag = randomUUID().slice(0, 8);
  const ids: Record<string, string> = {};
  const id = (name: string) => ids[name]!;
  let cardId = '';
  let copyId = '';
  let lotId = '';

  const coinsOf = async (name: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { id: id(name) } })).coins;
  const lot = () => prisma.auction.findUniqueOrThrow({ where: { id: lotId } });
  const list = async (startingBid = 100) => {
    const listed = await createListing(id('seller'), {
      userCardId: copyId,
      startingBid,
      buyoutPrice: null,
      durationHours: 24,
    });
    if (listed.kind !== 'ok') throw new Error(listed.kind);
    lotId = listed.auction.id;
  };
  const settle = async () => {
    const { expiresAt } = await lot();
    return settleDueAuctions(new Date(expiresAt.getTime() + 1), lotId);
  };
  /** While a lot runs, the leader is down by exactly the price and everybody else is whole. */
  const expectOnlyTheLeaderPaid = async () => {
    const { currentBid, highestBidderId } = await lot();
    for (const name of BIDDERS) {
      expect(await coinsOf(name), name).toBe(
        PURSE - (highestBidderId === id(name) ? currentBid : 0),
      );
    }
    expect(await coinsOf('seller')).toBe(PURSE);
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.AUCTIONS_TEST_DATABASE_URL;
    vi.stubEnv('BOTS_ENABLED', '0');
    for (const name of ['seller', ...BIDDERS]) {
      const user = await prisma.user.create({
        data: {
          username: `${name}${tag}`,
          email: `${tag}-${name}@example.invalid`,
          emailVerifiedAt: new Date(),
          // Old enough for the limits on recent accounts not to apply.
          createdAt: new Date(Date.now() - 90 * 86_400_000),
        },
        select: { id: true },
      });
      ids[name] = user.id;
    }
    const title = `Auction ${tag}`;
    const card = await prisma.card.create({
      data: { wikiTitle: title, displayTitle: title, snippet: 'x', rarity: 'RARE' },
      select: { id: true },
    });
    cardId = card.id;
  });

  beforeEach(async () => {
    // A lot outlives its copy, so it has to go by itself.
    await prisma.auction.deleteMany({ where: { cardId } });
    await prisma.userCard.deleteMany({ where: { cardId } });
    await prisma.user.updateMany({
      where: { id: { in: Object.values(ids) } },
      data: { coins: PURSE },
    });
    const copy = await prisma.userCard.create({
      data: { userId: id('seller'), cardId },
      select: { id: true },
    });
    copyId = copy.id;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await prisma.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
    await prisma.card.deleteMany({ where: { id: cardId } });
    await prisma.$disconnect();
  });

  it('runs a lot from listing to sale: the loser is refunded, the seller gets 95%', async () => {
    await list();
    expect(await placeBid(lotId, id('ann'), 100)).toMatchObject({ kind: 'ok', amount: 100 });
    expect(await placeBid(lotId, id('ben'), 104)).toEqual({ kind: 'too_low', minimum: 105 });
    await expectOnlyTheLeaderPaid();
    expect(await placeBid(lotId, id('ben'), 130)).toMatchObject({
      kind: 'ok',
      coinsRemaining: PURSE - 130,
      outbidBidderId: id('ann'),
    });
    await expectOnlyTheLeaderPaid();

    expect((await settle()).settled).toMatchObject([
      { outcome: 'sold', price: 130, fee: 6, winnerId: id('ben') },
    ]);
    expect(await coinsOf('seller')).toBe(PURSE + 124);
    expect(await coinsOf('ann')).toBe(PURSE);
    expect(await coinsOf('ben')).toBe(PURSE - 130);
    expect(await prisma.userCard.findUniqueOrThrow({ where: { id: copyId } })).toMatchObject({
      userId: id('ben'),
      inAuction: false,
    });
    // Closing it again pays nobody twice.
    expect((await settle()).settled).toEqual([]);
    expect(await coinsOf('seller')).toBe(PURSE + 124);
  });

  it('lets the leader change their maximum without paying, within their purse', async () => {
    await list();
    await placeBid(lotId, id('ann'), 100);
    expect(await placeBid(lotId, id('ann'), 100, 99)).toEqual({ kind: 'too_low', minimum: 100 });
    // 100 are already held, so everything they own is the most they can name.
    expect(await placeBid(lotId, id('ann'), 100, PURSE + 1)).toMatchObject({
      kind: 'insufficient',
    });
    expect((await lot()).proxyCeiling).toBeNull();
    expect(await placeBid(lotId, id('ann'), 100, PURSE)).toMatchObject({
      kind: 'ok',
      amount: 100,
      defended: false,
      coinsRemaining: PURSE - 100,
    });
    expect(await lot()).toMatchObject({ currentBid: 100, proxyCeiling: PURSE });
    expect(await placeBid(lotId, id('ann'), 100, 100)).toMatchObject({ kind: 'ok' });
    expect(await lot()).toMatchObject({ currentBid: 100, proxyBidderId: null, proxyCeiling: null });
    expect(await prisma.bid.count({ where: { auctionId: lotId } })).toBe(1);
    await expectOnlyTheLeaderPaid();
  });

  it('keeps bots off a lot as soon as a player has bid on it', async () => {
    await list();
    await prisma.user.update({ where: { id: id('cat') }, data: { isBot: true } });
    try {
      const bot = { botOnly: true };
      expect(await placeBid(lotId, id('cat'), 100, undefined, bot)).toMatchObject({ kind: 'ok' });
      expect(await placeBid(lotId, id('cat'), 120, undefined, bot)).toMatchObject({ kind: 'ok' });
      expect(await placeBid(lotId, id('ann'), 150)).toMatchObject({ kind: 'ok' });
      expect(await placeBid(lotId, id('cat'), 200, undefined, bot)).toEqual({ kind: 'outpaced' });
      await expectOnlyTheLeaderPaid();
    } finally {
      await prisma.user.update({ where: { id: id('cat') }, data: { isBot: false } });
    }
  });

  it('gives a lot more time when a bid lands in its last seconds', async () => {
    await list();
    expect(await placeBid(lotId, id('ann'), 100)).toMatchObject({ extended: false });
    const soon = new Date(Date.now() + 5_000);
    await prisma.auction.update({ where: { id: lotId }, data: { expiresAt: soon } });
    expect(await placeBid(lotId, id('ben'), 150)).toMatchObject({ kind: 'ok', extended: true });
    expect((await lot()).expiresAt.getTime()).toBeGreaterThan(soon.getTime());
  });

  it('stops a seller at their number of lots, and frees the place of a cancelled one', async () => {
    const { maxActiveAuctions } = limitsForUser({
      subscriptionTier: 'FREE',
      subscriptionExpiresAt: null,
    });
    const copies = await prisma.userCard.createManyAndReturn({
      data: Array.from({ length: maxActiveAuctions + 1 }, () => ({
        userId: id('seller'),
        cardId,
      })),
      select: { id: true },
    });
    const offer = (userCardId: string) =>
      createListing(id('seller'), {
        userCardId,
        startingBid: 100,
        buyoutPrice: null,
        durationHours: 24,
      });
    for (const copy of copies.slice(0, -1)) {
      const listed = await offer(copy.id);
      expect(listed.kind).toBe('ok');
      if (listed.kind === 'ok') lotId = listed.auction.id;
    }
    const last = copies.at(-1)!.id;
    expect(await offer(last)).toMatchObject({ kind: 'capped', activeCount: maxActiveAuctions });
    expect(await prisma.userCard.findUniqueOrThrow({ where: { id: last } })).toMatchObject({
      inAuction: false,
    });
    expect((await cancelListing(lotId, id('seller'))).kind).toBe('ok');
    expect((await offer(last)).kind).toBe('ok');
  });

  it('refuses the seller, a short purse, an ended lot and one that does not exist', async () => {
    await list();
    expect(await placeBid(lotId, id('seller'), 500)).toEqual({ kind: 'own_auction' });
    expect(await placeBid(lotId, id('ann'), PURSE + 1)).toMatchObject({ kind: 'insufficient' });
    expect(await placeBid(lotId, id('ann'), 99)).toEqual({ kind: 'too_low', minimum: 100 });
    expect(await placeBid(randomUUID(), id('ann'), 100)).toEqual({ kind: 'not_found' });
    await prisma.auction.update({
      where: { id: lotId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await placeBid(lotId, id('ann'), 100)).toEqual({ kind: 'ended' });
    await settle();
    expect(await placeBid(lotId, id('ann'), 100)).toEqual({ kind: 'not_active' });
    expect(await prisma.bid.count({ where: { auctionId: lotId } })).toBe(0);
    await expectOnlyTheLeaderPaid();
  });

  it('gives the card back when nobody bids, and when the seller changes their mind', async () => {
    await list();
    expect((await settle()).settled).toMatchObject([{ outcome: 'expired', winnerId: null }]);
    await list();
    expect(await cancelListing(lotId, id('ann'))).toEqual({ kind: 'forbidden' });
    expect(await cancelListing(lotId, id('seller'))).toMatchObject({ kind: 'ok' });
    expect(await prisma.userCard.findUniqueOrThrow({ where: { id: copyId } })).toMatchObject({
      userId: id('seller'),
      inAuction: false,
    });
    await list();
    await placeBid(lotId, id('ann'), 100);
    expect(await cancelListing(lotId, id('seller'))).toEqual({ kind: 'has_bids' });
  });

  it('lists a copy once, and never one that belongs to someone else', async () => {
    await list();
    const again = { userCardId: copyId, startingBid: 100, buyoutPrice: null, durationHours: 24 };
    expect(await createListing(id('seller'), again)).toEqual({ kind: 'already_listed' });
    expect(await createListing(id('ann'), again)).toEqual({ kind: 'not_owned' });
  });

  it.each([1, 2, 3])('always leaves the lead to the highest maximum (game %i)', async (game) => {
    // A small generator with a fixed start, so a failing game can be played again.
    let state = game * 7919;
    const roll = (below: number) => {
      state = (state * 48_271) % 2_147_483_647;
      return state % below;
    };
    await list();
    const limits = new Map<Bidder, number>();
    for (let turn = 0; turn < 25; turn += 1) {
      const before = await lot();
      const name = BIDDERS[roll(BIDDERS.length)]!;
      const minimum = minNextBid(before);
      const amount = minimum - 2 + roll(40);
      const maximum = roll(2) ? amount + roll(400) : undefined;
      // Changing your own maximum is another path, with its own tests.
      if (before.highestBidderId === id(name)) continue;
      const answer = await placeBid(lotId, id(name), amount, maximum);
      const after = await lot();
      if (amount < minimum) {
        expect(answer).toEqual({ kind: 'too_low', minimum });
        expect(after).toEqual(before);
        continue;
      }
      expect(answer.kind).toBe('ok');
      // Deleted first, so that the map keeps the order in which the limits were given.
      limits.delete(name);
      limits.set(name, maximum ?? amount);
      // The lead goes to the highest limit anyone gave, and the first to give it wins a tie.
      const [leader, limit] = [...limits].reduce((best, one) => (one[1] > best[1] ? one : best));
      expect(after.highestBidderId).toBe(id(leader));
      expect(after.currentBid).toBeLessThanOrEqual(limit);
      expect(after.currentBid).toBeGreaterThan(before.currentBid);
      await expectOnlyTheLeaderPaid();
    }
  });

  it('loses no coin when everybody bids at the same moment', async () => {
    await list();
    const answers = await Promise.all(
      Array.from({ length: 24 }, (_, n) =>
        placeBid(lotId, id(BIDDERS[n % 3]!), 100 + n * 30, n % 2 ? 130 + n * 31 : undefined),
      ),
    );
    expect(answers.some((answer) => answer.kind === 'ok')).toBe(true);
    await expectOnlyTheLeaderPaid();
  });
});
