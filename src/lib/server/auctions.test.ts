/**
 * lib/server/auctions.test.ts
 * ---------------------------------------------------------------------------
 * Engine tests for auction concurrency guards: every terminal write is
 * conditional, so a rival bid, buyout or settlement winning the race turns
 * the loser into a retryable outcome instead of double-applying.
 *
 * The transaction bodies run against a fake tx (no live database); what
 * this pins is the guard contract, not Prisma itself.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buyoutAuction,
  cancelListing,
  createListing,
  placeBid,
  settleDueAuctions,
  listMyBids,
} from './auctions';
import { soldEmail } from '@/lib/server/email-notices';

vi.mock('@/lib/server/email-notices', () => ({
  emailAuctionNotice: vi.fn(),
  soldEmail: vi.fn(() => ({})),
}));
vi.mock('@/lib/prisma', () => {
  const tx = {
    $queryRaw: vi.fn(),
    auction: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    user: { updateMany: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
    userCard: { update: vi.fn(), findUnique: vi.fn(), delete: vi.fn() },
    bid: {
      create: vi.fn(),
      groupBy: vi.fn(async () => [{ auctionId: 'lost', _count: { _all: 3 } }]),
    },
    trade: { updateMany: vi.fn() },
    marketSale: { create: vi.fn() },
    playerActivity: { aggregate: vi.fn(async () => ({ _sum: { points: null } })) },
  };
  return {
    prisma: { ...tx, $transaction: vi.fn((callback: (tx: unknown) => unknown) => callback(tx)) },
  };
});

import { prisma } from '@/lib/prisma';

it('includes instant purchases and lost bids once in settled history', async () => {
  const base = {
    startingBid: 100,
    buyoutPrice: 200,
    currentBid: 200,
    expiresAt: new Date(),
    updatedAt: new Date(),
    seller: { id: 'seller', username: 'Seller' },
    card: {
      id: 'card',
      wikiTitle: 'Article',
      displayTitle: 'Article',
      snippet: 'Summary',
      imageUrl: null,
      customImageUrl: null,
      pageUrl: null,
      rarity: 'COMMON',
      atk: 10,
      def: 10,
      pageviews: 1,
      categories: [],
      isSensitive: false,
    },
  };
  vi.mocked(prisma.auction.findMany)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([
      { ...base, id: 'instant', status: 'COMPLETED', highestBidderId: 'buyer', bids: [] },
      {
        ...base,
        id: 'lost',
        status: 'COMPLETED',
        highestBidderId: 'rival',
        bids: [{ amount: 100 }],
      },
    ] as never);
  vi.mocked(prisma.auction.count)
    .mockResolvedValueOnce(0)
    .mockResolvedValueOnce(2)
    .mockResolvedValueOnce(1);
  const result = await listMyBids('buyer');
  expect(
    result.history.map((row) => ({ id: row.auctionId, winning: row.winning, amount: row.myBid })),
  ).toEqual([
    { id: 'instant', winning: true, amount: 200 },
    { id: 'lost', winning: false, amount: 100 },
  ]);
  expect(result.history.map((row) => row.bidsCount)).toEqual([0, 3]);
  expect(result).toMatchObject({
    activeCount: 0,
    historyCount: 2,
    wonCount: 1,
    historyCursor: null,
  });
  expect(vi.mocked(prisma.auction.findMany).mock.calls[1]![0]).toMatchObject({
    take: 25,
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    where: {
      AND: [
        {
          OR: [{ id: { in: ['lost'] } }, { highestBidderId: 'buyer' }],
        },
        { status: { not: 'ACTIVE' } },
      ],
    },
  });
});

it('returns a stable keyset cursor for the next bounded settled-history page', async () => {
  const rows = Array.from({ length: 25 }, (_, index) => ({
    id: `auction-${index}`,
    status: 'COMPLETED',
    startingBid: 100,
    buyoutPrice: null,
    currentBid: 100,
    highestBidderId: 'buyer',
    expiresAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date(`2026-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`),
    seller: { id: 'seller', username: 'Seller' },
    bids: [{ amount: 100 }],
    card: {
      id: 'card',
      wikiTitle: 'Article',
      displayTitle: 'Article',
      snippet: 'Summary',
      imageUrl: null,
      customImageUrl: null,
      pageUrl: null,
      rarity: 'COMMON',
      atk: 10,
      def: 10,
      pageviews: 1,
      categories: [],
      isSensitive: false,
    },
  }));
  vi.mocked(prisma.auction.findMany)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce(rows as never);
  vi.mocked(prisma.auction.count)
    .mockResolvedValueOnce(0)
    .mockResolvedValueOnce(25)
    .mockResolvedValueOnce(25);

  const result = await listMyBids('buyer');
  expect(result.history).toHaveLength(24);
  expect(result.historyCursor).toBeTruthy();
  const cursor = Buffer.from(result.historyCursor!, 'base64url').toString('utf8');
  expect(JSON.parse(cursor)).toMatchObject({ id: 'auction-23', date: expect.any(String) });
});

it('rejects malformed or oversized auction history cursors', async () => {
  await expect(listMyBids('buyer', { history: 'bad cursor' })).rejects.toThrow(
    'Invalid history cursor.',
  );
  await expect(listMyBids('buyer', { active: 'a'.repeat(257) })).rejects.toThrow(
    'Invalid history cursor.',
  );
});

it('bounds active bids and advances on a stable expiry cursor', async () => {
  const rows = Array.from({ length: 25 }, (_, index) => ({
    id: `active-${index}`,
    status: 'ACTIVE',
    startingBid: 100,
    buyoutPrice: null,
    currentBid: 100,
    highestBidderId: 'buyer',
    expiresAt: new Date(`2026-02-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    seller: { id: 'seller', username: 'Seller' },
    bids: [{ amount: 100 }],
    card: {
      id: 'card',
      wikiTitle: 'Article',
      displayTitle: 'Article',
      snippet: 'Summary',
      imageUrl: null,
      customImageUrl: null,
      pageUrl: null,
      rarity: 'COMMON',
      atk: 10,
      def: 10,
      pageviews: 1,
      categories: [],
      isSensitive: false,
    },
  }));
  vi.mocked(prisma.auction.findMany)
    .mockResolvedValueOnce(rows as never)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([]);
  vi.mocked(prisma.auction.count)
    .mockResolvedValueOnce(25)
    .mockResolvedValueOnce(0)
    .mockResolvedValueOnce(0);

  const first = await listMyBids('buyer');
  expect(first.active).toHaveLength(24);
  expect(first.activeCount).toBe(25);
  expect(first.activeCursor).toBeTruthy();
  const cursor = Buffer.from(first.activeCursor!, 'base64url').toString('utf8');
  expect(JSON.parse(cursor)).toMatchObject({ id: 'active-23', date: expect.any(String) });

  vi.mocked(prisma.auction.count).mockResolvedValue(25);
  await listMyBids('buyer', { active: first.activeCursor });
  expect(vi.mocked(prisma.auction.findMany).mock.calls[2]![0]?.where).toMatchObject({
    AND: [
      {
        AND: [
          { OR: [{ id: { in: ['lost'] } }, { highestBidderId: 'buyer' }] },
          { status: 'ACTIVE' },
        ],
      },
      {
        OR: [
          { expiresAt: { gt: expect.any(Date) } },
          { expiresAt: expect.any(Date), id: { lt: 'active-23' } },
        ],
      },
    ],
  });
});

const tx = prisma as unknown as {
  auction: {
    findUnique: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    count: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  user: {
    updateMany: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    findUnique: ReturnType<typeof vi.fn>;
  };
  userCard: {
    update: ReturnType<typeof vi.fn>;
    findUnique: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  bid: { create: ReturnType<typeof vi.fn> };
  marketSale: { create: ReturnType<typeof vi.fn> };
};

/** An account old enough to bid without a limit. */
const established = {
  isBot: false,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  emailVerifiedAt: new Date('2026-01-01T00:00:00Z'),
};

function liveAuction() {
  return {
    id: 'a-1',
    status: 'ACTIVE',
    sellerId: 'u-seller',
    startingBid: 100,
    currentBid: 100,
    highestBidderId: 'u-prev',
    expiresAt: new Date(Date.now() + 3_600_000),
    userCardId: 'copy-1',
    cardId: 'card-1',
    card: { rarity: 'COMMON', displayTitle: 'Mount Fuji' },
    seller: { isHouse: false, isBot: false },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
  tx.auction.findFirst.mockResolvedValue(null);
  tx.user.findUnique.mockResolvedValue({ coins: 1000, ...established });
});

/** The lot's price is still the one the bid saw, so the bid gets hold of its row. */
function lotHeld() {
  vi.mocked(prisma.$queryRaw).mockResolvedValue([{ id: 'a-1' }]);
}

describe('createListing capacity races', () => {
  it('refuses to list a favorite copy even when the client sends its id directly', async () => {
    tx.userCard.findUnique.mockResolvedValue({ id: 'copy-1', userId: 'seller', isFavorite: true });
    expect(
      await createListing('seller', {
        userCardId: 'copy-1',
        startingBid: 100,
        buyoutPrice: 200,
        durationHours: 24,
      }),
    ).toEqual({ kind: 'favorite_locked' });
    expect(tx.auction.create).not.toHaveBeenCalled();
    expect(tx.userCard.update).not.toHaveBeenCalled();
  });

  it('refuses to escrow a copy fielded in an active battle', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ id: 'battle' }]);
    expect(
      await createListing('seller', {
        userCardId: 'copy-1',
        startingBid: 100,
        buyoutPrice: null,
        durationHours: 24,
      }),
    ).toEqual({ kind: 'battle_locked' });
    expect(tx.auction.create).not.toHaveBeenCalled();
    expect(tx.userCard.update).not.toHaveBeenCalled();
  });

  it('rechecks a rival listing after a serialization conflict instead of listing the same copy twice', async () => {
    vi.mocked(prisma.$transaction).mockRejectedValueOnce({ code: 'P2034' });
    tx.userCard.findUnique.mockResolvedValue({ id: 'copy-1', userId: 'seller', isFavorite: false });
    tx.auction.findFirst.mockResolvedValue({ id: 'rival-listing' });
    expect(
      await createListing('seller', {
        userCardId: 'copy-1',
        startingBid: 100,
        buyoutPrice: null,
        durationHours: 24,
      }),
    ).toEqual({ kind: 'already_listed' });
    expect(prisma.$transaction).toHaveBeenLastCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
    expect(tx.auction.create).not.toHaveBeenCalled();
    expect(tx.userCard.update).not.toHaveBeenCalled();
  });
});

describe('placeBid race guard', () => {
  beforeEach(lotHeld);

  it('answers a beaten bid without waiting in line for the lot', async () => {
    tx.auction.findUnique.mockResolvedValue(liveAuction());
    const calls = vi.mocked(prisma.$transaction).mock.calls.length;
    expect(await placeBid('a-1', 'u-me', 104)).toEqual({ kind: 'too_low', minimum: 105 });
    expect(vi.mocked(prisma.$transaction).mock.calls.length).toBe(calls);
  });

  it('looks at the new price when another bid landed while it waited', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([]);
    tx.auction.findUnique
      .mockResolvedValueOnce(liveAuction())
      .mockResolvedValue({ ...liveAuction(), currentBid: 150, highestBidderId: 'u-rival' });
    expect(await placeBid('a-1', 'u-me', 150)).toEqual({ kind: 'too_low', minimum: 158 });
    expect(tx.user.updateMany).not.toHaveBeenCalled();
  });

  it('still places a bid that beats the one that landed first', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([]);
    tx.auction.findUnique
      .mockResolvedValueOnce(liveAuction())
      .mockResolvedValue({ ...liveAuction(), currentBid: 150, highestBidderId: 'u-rival' });
    tx.user.updateMany.mockResolvedValue({ count: 1 });
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
    expect(await placeBid('a-1', 'u-me', 300)).toMatchObject({
      kind: 'ok',
      amount: 300,
      outbidBidderId: 'u-rival',
    });
  });

  it('claims the standing bid before moving escrow', async () => {
    tx.auction.findUnique.mockResolvedValue(liveAuction());
    tx.user.updateMany.mockResolvedValue({ count: 1 });
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
    const result = await placeBid('a-1', 'u-me', 150);
    expect(result).toMatchObject({ kind: 'ok', amount: 150 });
    expect(tx.auction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'a-1', status: 'ACTIVE', currentBid: 100 }),
      }),
    );
    expect(tx.bid.create).toHaveBeenCalled();
  });

  it('reports outpaced, not an error, when rival bids keep winning every new try', async () => {
    const calls = vi.mocked(prisma.$transaction).mock.calls.length;
    for (let i = 0; i < 7; i += 1) {
      vi.mocked(prisma.$transaction).mockRejectedValueOnce({ code: 'P2034' });
    }
    expect(await placeBid('a-1', 'u-me', 150)).toEqual({ kind: 'outpaced' });
    expect(vi.mocked(prisma.$transaction).mock.calls.length - calls).toBe(7);
  });

  it('reports outpaced when a rival moves the board first', async () => {
    tx.auction.findUnique.mockResolvedValue(liveAuction());
    tx.user.updateMany.mockResolvedValue({ count: 1 });
    tx.auction.updateMany.mockResolvedValue({ count: 0 });
    const result = await placeBid('a-1', 'u-me', 150);
    expect(result).toEqual({ kind: 'outpaced' });
    expect(tx.bid.create).not.toHaveBeenCalled();
  });
});

describe('placeBid by a recent account', () => {
  beforeEach(lotHeld);
  beforeEach(() => {
    tx.user.findUnique.mockResolvedValue({
      coins: 5000,
      isBot: false,
      createdAt: new Date(),
      emailVerifiedAt: new Date(),
    });
    tx.user.updateMany.mockResolvedValue({ count: 1 });
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
  });

  it("stops a bid, or a maximum, far above the usual price on a player's lot", async () => {
    tx.auction.findUnique.mockResolvedValue({ ...liveAuction(), currentBid: 50 });
    expect(await placeBid('a-1', 'u-me', 101)).toEqual({ kind: 'over_limit', limit: 100 });
    expect(await placeBid('a-1', 'u-me', 90, 4000)).toEqual({ kind: 'over_limit', limit: 100 });
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(await placeBid('a-1', 'u-me', 100)).toMatchObject({ kind: 'ok' });
  });

  it("leaves the merchant's lots open", async () => {
    tx.auction.findUnique.mockResolvedValue({ ...liveAuction(), seller: { isHouse: true } });
    expect(await placeBid('a-1', 'u-me', 900)).toMatchObject({ kind: 'ok' });
  });
});

describe('placeBid proxy defense', () => {
  beforeEach(lotHeld);
  // The proxy owner leads at 100 with a 300 ceiling (100 already escrowed).
  function proxiedAuction(ceiling = 300) {
    return {
      ...liveAuction(),
      highestBidderId: 'u-proxy',
      proxyBidderId: 'u-proxy',
      proxyCeiling: ceiling,
    };
  }

  function debitedUsers() {
    return tx.user.updateMany.mock.calls.map(
      (call) => (call[0] as { where: { id: string } }).where.id,
    );
  }

  beforeEach(() => {
    tx.auction.findUnique.mockResolvedValue(proxiedAuction());
    tx.user.updateMany.mockResolvedValue({ count: 1 });
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
    tx.user.findUnique.mockResolvedValue({ coins: 500, ...established });
  });

  it('answers one raise above the challenger and keeps the rest of its ceiling', async () => {
    const result = await placeBid('a-1', 'u-me', 150);
    expect(result).toMatchObject({ kind: 'ok', defended: true, outbidBidderId: null });
    // minNextBid(150) = max(151, ceil(150 * 1.05)) = 158; the leader tops up 58.
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u-proxy', coins: { gte: 58 } },
      data: { coins: { decrement: 58 }, coinReason: expect.stringMatching(/^auction_/) },
    });
    const claim = tx.auction.updateMany.mock.calls[0]?.[0] as { data: Record<string, unknown> };
    expect(claim.data).toMatchObject({ currentBid: 158, highestBidderId: 'u-proxy' });
    expect(claim.data).not.toHaveProperty('proxyBidderId');
    // The challenger's balance never moves, so nothing is refunded.
    expect(debitedUsers()).not.toContain('u-me');
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.bid.create).toHaveBeenCalledTimes(2);
  });

  it('caps the defense at its own ceiling and retires a spent proxy', async () => {
    const result = await placeBid('a-1', 'u-me', 150, 290);
    expect(result).toMatchObject({ kind: 'ok', defended: true, amount: 290 });
    // minNextBid(290) = 305 is above the 300 ceiling, so the leader stops at 300.
    expect(tx.auction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          currentBid: 300,
          highestBidderId: 'u-proxy',
          proxyBidderId: null,
          proxyCeiling: null,
        }),
      }),
    );
  });

  it('gives a tie to the earlier ceiling', async () => {
    const result = await placeBid('a-1', 'u-me', 150, 300);
    expect(result).toMatchObject({ kind: 'ok', defended: true });
    expect(tx.auction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ currentBid: 300, highestBidderId: 'u-proxy' }),
      }),
    );
  });

  it('refuses a ceiling the challenger cannot cover', async () => {
    tx.user.findUnique.mockResolvedValue({ coins: 200, ...established });
    const result = await placeBid('a-1', 'u-me', 150, 290);
    expect(result).toMatchObject({ kind: 'insufficient' });
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.auction.updateMany).not.toHaveBeenCalled();
  });

  it('beats a lower proxy at one raise above it and keeps the new ceiling', async () => {
    tx.auction.findUnique.mockResolvedValue(proxiedAuction(200));
    const result = await placeBid('a-1', 'u-me', 150, 400);
    // minNextBid(200) = 210, between the typed 150 and the 400 ceiling.
    expect(result).toMatchObject({
      kind: 'ok',
      defended: false,
      amount: 210,
      outbidBidderId: 'u-proxy',
    });
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u-me', coins: { gte: 210 } },
      data: { coins: { decrement: 210 }, coinReason: expect.stringMatching(/^auction_/) },
    });
    expect(tx.auction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          currentBid: 210,
          highestBidderId: 'u-me',
          proxyBidderId: 'u-me',
          proxyCeiling: 400,
        }),
      }),
    );
    // The beaten leader gets back exactly the 100 they had in escrow.
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'u-proxy' },
      data: { coins: { increment: 100 }, coinReason: expect.stringMatching(/^auction_/) },
    });
  });

  it('lets the leader raise their own bid, paying only the difference', async () => {
    tx.auction.findUnique.mockResolvedValue(liveAuction());
    expect(await placeBid('a-1', 'u-prev', 150)).toMatchObject({
      kind: 'ok',
      amount: 150,
      leadingBid: 150,
      outbidBidderId: null,
    });
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u-prev', coins: { gte: 50 } },
      data: { coins: { decrement: 50 }, coinReason: expect.stringMatching(/^auction_/) },
    });
    // Nobody is refunded.
    expect(tx.user.update).not.toHaveBeenCalled();
    // The raise still has to reach the next minimum.
    expect(await placeBid('a-1', 'u-prev', 100)).toMatchObject({ kind: 'too_low' });
  });

  it('lets the leader change only their maximum', async () => {
    tx.auction.findUnique.mockResolvedValue(liveAuction());
    expect(await placeBid('a-1', 'u-prev', 100, 400)).toMatchObject({
      kind: 'ok',
      amount: 100,
      leadingBid: 100,
      outbidBidderId: null,
      extended: false,
    });
    expect(tx.auction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { proxyBidderId: 'u-prev', proxyCeiling: 400 } }),
    );
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.bid.create).not.toHaveBeenCalled();
    // At the current price the maximum is dropped.
    await placeBid('a-1', 'u-prev', 100, 100);
    expect(tx.auction.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { proxyBidderId: null, proxyCeiling: null } }),
    );
    // A maximum the balance can't cover is refused.
    expect(await placeBid('a-1', 'u-prev', 100, 5000)).toMatchObject({ kind: 'insufficient' });
  });

  it('yields and clears the proxy when the ceiling falls short', async () => {
    tx.auction.findUnique.mockResolvedValue(proxiedAuction(120));
    const result = await placeBid('a-1', 'u-me', 150);
    expect(result).toMatchObject({ kind: 'ok', defended: false, amount: 150 });
    expect(tx.auction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          highestBidderId: 'u-me',
          proxyBidderId: null,
          proxyCeiling: null,
        }),
      }),
    );
  });

  it('forfeits a proxy whose owner can no longer top up', async () => {
    tx.user.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValue({ count: 1 });
    const result = await placeBid('a-1', 'u-me', 150);
    expect(result).toMatchObject({ kind: 'ok', defended: false, amount: 150 });
    expect(debitedUsers()).toEqual(['u-proxy', 'u-me']);
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'u-proxy' },
      data: { coins: { increment: 100 }, coinReason: expect.stringMatching(/^auction_/) },
    });
  });

  it('ignores and clears a proxy whose owner no longer leads', async () => {
    tx.auction.findUnique.mockResolvedValue({
      ...proxiedAuction(),
      highestBidderId: 'u-prev',
    });
    const result = await placeBid('a-1', 'u-me', 150);
    expect(result).toMatchObject({ kind: 'ok', defended: false, outbidBidderId: 'u-prev' });
    expect(debitedUsers()).toEqual(['u-me']);
    expect(tx.auction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ proxyBidderId: null, proxyCeiling: null }),
      }),
    );
  });

  it('registers a ceiling above the paid amount', async () => {
    tx.auction.findUnique.mockResolvedValue(liveAuction());
    const result = await placeBid('a-1', 'u-me', 150, 400);
    expect(result).toMatchObject({ kind: 'ok', defended: false });
    expect(tx.auction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ proxyBidderId: 'u-me', proxyCeiling: 400 }),
      }),
    );
  });
});

describe('placeBid anti-sniping', () => {
  beforeEach(lotHeld);
  beforeEach(() => {
    tx.user.updateMany.mockResolvedValue({ count: 1 });
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
    tx.user.findUnique.mockResolvedValue({ coins: 500, ...established });
  });

  it('extends the clock when bidding inside the snipe window', async () => {
    tx.auction.findUnique.mockResolvedValue({
      ...liveAuction(),
      expiresAt: new Date(Date.now() + 5_000),
    });
    const before = Date.now();
    const result = await placeBid('a-1', 'u-me', 150);
    expect(result).toMatchObject({ kind: 'ok', extended: true });
    const claim = tx.auction.updateMany.mock.calls[0]?.[0] as {
      data: { expiresAt?: Date };
    };
    const extended = claim.data.expiresAt?.getTime() ?? 0;
    expect(extended).toBeGreaterThanOrEqual(before + 60_000);
    expect(extended).toBeLessThanOrEqual(Date.now() + 60_000);
  });

  it('counts the last 30 seconds as the end, and nothing before', async () => {
    for (const [left, extended] of [
      [29_000, true],
      [31_000, false],
    ] as const) {
      tx.auction.findUnique.mockResolvedValue({
        ...liveAuction(),
        expiresAt: new Date(Date.now() + left),
      });
      expect(await placeBid('a-1', 'u-me', 150)).toMatchObject({ kind: 'ok', extended });
    }
  });

  it('leaves the clock alone outside the window', async () => {
    tx.auction.findUnique.mockResolvedValue(liveAuction());
    const result = await placeBid('a-1', 'u-me', 150);
    expect(result).toMatchObject({ kind: 'ok', extended: false });
    const claim = tx.auction.updateMany.mock.calls[0]?.[0] as {
      data: { expiresAt?: Date };
    };
    expect(claim.data.expiresAt).toBeUndefined();
  });
});
describe('buyoutAuction race guard', () => {
  it('records the actual buyer and paid price while refunding previous escrow', async () => {
    tx.auction.findUnique.mockResolvedValue(buyoutRow());
    tx.user.updateMany.mockResolvedValue({ count: 1 });
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
    vi.mocked(prisma.trade.updateMany).mockResolvedValue({ count: 0 });
    tx.user.findUnique.mockResolvedValue({ coins: 500, ...established });
    expect(await buyoutAuction('a-1', 'u-me')).toMatchObject({ kind: 'ok', price: 500 });
    expect(tx.auction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'COMPLETED', highestBidderId: 'u-me', currentBid: 500, saleFee: 25 },
      }),
    );
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'u-prev' },
      data: { coins: { increment: 100 }, coinReason: expect.stringMatching(/^auction_/) },
    });
  });
  function buyoutRow() {
    return { ...liveAuction(), buyoutPrice: 500 };
  }

  it('contests a buyout that loses the stamp instead of double-spending', async () => {
    tx.auction.findUnique.mockResolvedValue(buyoutRow());
    tx.user.updateMany.mockResolvedValue({ count: 1 });
    tx.auction.updateMany.mockResolvedValue({ count: 0 });
    const result = await buyoutAuction('a-1', 'u-me');
    expect(result).toEqual({ kind: 'contested' });
    expect(tx.auction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          currentBid: 100,
          highestBidderId: 'u-prev',
          buyoutPrice: 500,
        }),
      }),
    );
    expect(tx.userCard.update).not.toHaveBeenCalled();
    expect(tx.marketSale.create).not.toHaveBeenCalled();
  });

  it('refuses instant-buy once bidding has reached the buyout price', async () => {
    tx.auction.findUnique.mockResolvedValue({ ...buyoutRow(), currentBid: 520 });
    const result = await buyoutAuction('a-1', 'u-me');
    expect(result).toEqual({ kind: 'bid_above_buyout' });
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.auction.updateMany).not.toHaveBeenCalled();
  });
});

describe('cancelListing race guard', () => {
  it('backs off when a bid lands mid-cancel', async () => {
    tx.auction.findUnique.mockResolvedValue({ ...liveAuction(), currentBid: 0 });
    tx.auction.updateMany.mockResolvedValue({ count: 0 });
    const result = await cancelListing('a-1', 'u-seller');
    expect(result).toEqual({ kind: 'not_active' });
    expect(tx.userCard.update).not.toHaveBeenCalled();
  });
});

describe('settleOneAuction race guard', () => {
  function dueAuction() {
    return {
      ...liveAuction(),
      expiresAt: new Date(Date.now() - 1_000),
      currentBid: 150,
      highestBidderId: 'u-winner',
    };
  }

  it('retries an adapter commit conflict and observes a rival completed settlement', async () => {
    vi.mocked(prisma.$transaction).mockRejectedValueOnce({
      name: 'DriverAdapterError',
      cause: { kind: 'TransactionWriteConflict' },
    });
    tx.auction.findMany.mockResolvedValue([{ id: 'a-1' }]);
    tx.auction.findUnique.mockResolvedValue({ ...dueAuction(), status: 'COMPLETED' });
    expect((await settleDueAuctions(new Date())).settled).toEqual([]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.marketSale.create).not.toHaveBeenCalled();
  });

  it('settles once and skips the re-run', async () => {
    tx.auction.findMany.mockResolvedValue([{ id: 'a-1' }]);
    tx.auction.findUnique.mockResolvedValue(dueAuction());
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
    const first = await settleDueAuctions(new Date());
    expect(first.settled).toHaveLength(1);
    expect(first.settled[0]).toMatchObject({ auctionId: 'a-1', outcome: 'sold' });
    expect(tx.userCard.update).toHaveBeenCalledTimes(1);

    tx.auction.updateMany.mockResolvedValue({ count: 0 });
    const second = await settleDueAuctions(new Date());
    expect(second.settled).toHaveLength(0);
    expect(tx.userCard.update).toHaveBeenCalledTimes(1);
  });

  it("names the buyer and the card in the seller's sold email", async () => {
    tx.auction.findMany.mockResolvedValue([{ id: 'a-1' }]);
    tx.auction.findUnique.mockResolvedValue({
      ...dueAuction(),
      seller: { isHouse: false, isBot: false },
      highestBidder: { isBot: false, username: 'Lumen' },
    });
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
    await settleDueAuctions(new Date());
    expect(soldEmail).toHaveBeenCalledWith({
      price: 150,
      fee: 7,
      buyerName: 'Lumen',
      cardTitle: 'Mount Fuji',
    });
  });

  it('keeps settling the rest of the batch when one lot fails', async () => {
    tx.auction.findMany.mockResolvedValue([{ id: 'a-broken' }, { id: 'a-1' }]);
    tx.auction.findUnique
      .mockRejectedValueOnce(new Error('unreadable lot'))
      .mockResolvedValue(dueAuction());
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { settled, failed } = await settleDueAuctions(new Date());
    expect(failed).toBe(1);
    expect(settled).toHaveLength(1);
    expect(settled[0]).toMatchObject({ auctionId: 'a-1', outcome: 'sold' });
    logged.mockRestore();
  });

  it('burns the coins of a won house lot and keeps it out of the price history', async () => {
    tx.auction.findMany.mockResolvedValue([{ id: 'a-1' }]);
    tx.auction.findUnique.mockResolvedValue({
      ...dueAuction(),
      sellerId: 'house_merchant',
      seller: { isHouse: true },
    });
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
    const { settled } = await settleDueAuctions(new Date());
    expect(settled[0]).toMatchObject({ outcome: 'sold', winnerId: 'u-winner', price: 150 });
    expect(tx.userCard.update).toHaveBeenCalledWith({
      where: { id: 'copy-1' },
      data: { userId: 'u-winner', inAuction: false, tags: [] },
    });
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.marketSale.create).not.toHaveBeenCalled();
  });

  it("counts a player's purchase of a bot's lot in the price history", async () => {
    tx.auction.findMany.mockResolvedValue([{ id: 'a-1' }]);
    tx.auction.findUnique.mockResolvedValue({ ...dueAuction(), seller: { isBot: true } });
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
    tx.user.findUnique.mockResolvedValue({ isBot: false });
    await settleDueAuctions(new Date());
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'u-seller' },
      data: { coins: { increment: 143 }, coinReason: expect.stringMatching(/^auction_/) },
    });
    expect(tx.marketSale.create).toHaveBeenCalledWith({
      data: { cardId: 'card-1', price: 150, soldAt: expect.any(Date) },
    });
  });

  it('keeps a sale between two bots out of the price history', async () => {
    tx.auction.findMany.mockResolvedValue([{ id: 'a-1' }]);
    tx.auction.findUnique.mockResolvedValue({ ...dueAuction(), seller: { isBot: true } });
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
    tx.user.findUnique.mockResolvedValue({ isBot: true });
    const { settled } = await settleDueAuctions(new Date());
    expect(settled[0]).toMatchObject({ outcome: 'sold', winnerId: 'u-winner', price: 150 });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'u-seller' },
      data: { coins: { increment: 143 }, coinReason: expect.stringMatching(/^auction_/) },
    });
    expect(tx.marketSale.create).not.toHaveBeenCalled();
  });

  it('removes an unsold house lot instead of returning it to the merchant', async () => {
    tx.auction.findMany.mockResolvedValue([{ id: 'a-1' }]);
    tx.auction.findUnique.mockResolvedValue({
      ...dueAuction(),
      currentBid: 0,
      highestBidderId: null,
      sellerId: 'house_merchant',
      seller: { isHouse: true },
    });
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
    const { settled } = await settleDueAuctions(new Date());
    expect(settled[0]).toMatchObject({ outcome: 'expired' });
    expect(tx.auction.delete).toHaveBeenCalledWith({ where: { id: 'a-1' } });
    expect(tx.userCard.delete).toHaveBeenCalledWith({ where: { id: 'copy-1' } });
    expect(tx.userCard.update).not.toHaveBeenCalled();
  });

  it('pays a repeated sale between two players but keeps its price out of the history', async () => {
    tx.auction.findMany.mockResolvedValue([{ id: 'a-1' }]);
    tx.auction.findUnique.mockResolvedValue(dueAuction());
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
    tx.auction.findFirst.mockResolvedValue({ id: 'earlier' });
    await settleDueAuctions(new Date());
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'u-seller' },
      data: { coins: { increment: 143 }, coinReason: expect.stringMatching(/^auction_/) },
    });
    expect(tx.marketSale.create).not.toHaveBeenCalled();
  });

  // Regression: a copy sold through ordinary expiry settlement left any
  // pending trade pinning it dangling PENDING forever - the buyout path
  // already cancels these, settlement must match it.
  it('cancels a rival pending trade on the copy it just sold', async () => {
    tx.auction.findMany.mockResolvedValue([{ id: 'a-1' }]);
    tx.auction.findUnique.mockResolvedValue(dueAuction());
    tx.auction.updateMany.mockResolvedValue({ count: 1 });
    vi.mocked(prisma.trade.updateMany).mockResolvedValue({ count: 1 });
    await settleDueAuctions(new Date());
    expect(prisma.trade.updateMany).toHaveBeenCalledWith({
      where: { status: 'PENDING', offeredCards: { some: { userCardId: 'copy-1' } } },
      data: {
        status: 'CANCELLED',
        receiverNote: 'A card in this offer changed hands.',
        resolvedAt: expect.any(Date),
      },
    });
  });

  it('does not transfer or pay out a snapshot invalidated by a last-second bid', async () => {
    const snapshot = dueAuction();
    tx.auction.findMany.mockResolvedValue([{ id: 'a-1' }]);
    tx.auction.findUnique.mockResolvedValue(snapshot);
    tx.auction.updateMany.mockResolvedValue({ count: 0 });
    expect((await settleDueAuctions(new Date())).settled).toEqual([]);
    expect(tx.auction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          currentBid: 150,
          highestBidderId: 'u-winner',
          expiresAt: expect.objectContaining({ equals: snapshot.expiresAt }),
        }),
      }),
    );
    expect(tx.userCard.update).not.toHaveBeenCalled();
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.marketSale.create).not.toHaveBeenCalled();
  });
});
