/**
 * app/api/auctions/route.test.ts
 * ---------------------------------------------------------------------------
 * Route-level tests for the Phase-2 auction endpoints.
 *
 * No database, no network: the session, the engine and Prisma are all mocked.
 * What this pins down is the HTTP contract - auth gating, body validation
 * (including the `startingPrice` alias and the `{ amount }` / `{ buyout }`
 * branches), engine-result → status-code mapping, and the GET filter/sort
 * plumbing (rarity, search, price range, expiration ordering, pagination).
 *
 * Atomicity, escrow math and race safety live one layer down (engine + rules
 * tests) and are deliberately not re-tested here.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { buyoutAuction, cancelAuction, createAuction, placeBid } from '@/lib/auctions/engine';
import { prisma } from '@/lib/prisma';
import { GET, POST } from './route';
import { POST as postBid } from './[id]/bid/route';
import { POST as postCancel } from './[id]/cancel/route';

vi.mock('@/lib/server/scoped-search', async (original) => ({
  ...(await original<object>()),
  searchWithin: vi.fn(async (q: string | null) => (q ? ['c-2', 'c-1'] : null)),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/server/email-notices', () => ({
  emailAuctionNotice: vi.fn(),
  soldEmail: () => ({}),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/bots', () => ({ scheduleBotTick: vi.fn() }));
vi.mock('@/lib/auctions/engine', () => ({
  createAuction: vi.fn(),
  placeBid: vi.fn(),
  buyoutAuction: vi.fn(),
  cancelAuction: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    auction: { findMany: vi.fn(), findFirst: vi.fn(async () => null) },
    bid: { findMany: vi.fn(async () => []), groupBy: vi.fn(async () => []) },
  },
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedCreate = vi.mocked(createAuction);
const mockedPlaceBid = vi.mocked(placeBid);
const mockedBuyout = vi.mocked(buyoutAuction);
const mockedCancel = vi.mocked(cancelAuction);
const mockedFindMany = vi.mocked(prisma.auction.findMany);

function postRequest(url: string, body?: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function params(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

interface RowOverrides {
  id?: string;
  startingBid?: number;
  currentBid?: number;
  buyoutPrice?: number | null;
  expiresInMs?: number;
  rarity?: 'COMMON' | 'RARE';
  title?: string;
}

/** Minimal Prisma row satisfying the GET mapper. */
function auctionRow(overrides: RowOverrides = {}) {
  const now = Date.now();
  return {
    id: overrides.id ?? 'a-1',
    userCardId: 'copy-1',
    sellerId: 'seller-1',
    startingBid: overrides.startingBid ?? 50,
    buyoutPrice: overrides.buyoutPrice ?? null,
    currentBid: overrides.currentBid ?? 0,
    highestBidderId: null,
    highestBidder: null,
    expiresAt: new Date(now + (overrides.expiresInMs ?? 3_600_000)),
    createdAt: new Date(now - 60_000),
    updatedAt: new Date(now - 30_000),
    status: 'ACTIVE',
    seller: { id: 'seller-1', username: 'seller' },
    card: {
      id: 'card-1',
      wikiTitle: overrides.title ?? 'Ada Lovelace',
      displayTitle: overrides.title ?? 'Ada Lovelace',
      snippet: 'Pioneer of computing.',
      imageUrl: null,
      customImageUrl: null,
      isCustomArtwork: false,
      rarity: overrides.rarity ?? 'COMMON',
      atk: 60,
      def: 55,
      pageviews: 1000,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

// ---------------------------------------------------------------------------
// GET /api/auctions
// ---------------------------------------------------------------------------

describe('GET /api/auctions', () => {
  it('requires sign-in for mine=1', async () => {
    const res = await GET(new Request('http://localhost/api/auctions?mine=1'));
    expect(res.status).toBe(401);
    expect(mockedFindMany).not.toHaveBeenCalled();
  });

  it('restricts past sales to the signed-in listing owner and returns recent completions', async () => {
    expect((await GET(new Request('http://localhost/api/auctions?pastSales=1'))).status).toBe(400);
    mockedUserId.mockResolvedValue('seller-1');
    mockedFindMany.mockResolvedValue([
      { ...auctionRow({ id: 'sold' }), status: 'COMPLETED', currentBid: 120 },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ] as any);
    const response = await GET(new Request('http://localhost/api/auctions?mine=1&pastSales=1'));
    expect(response.status).toBe(200);
    expect(mockedFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          sellerId: 'seller-1',
          status: { in: ['SOLD', 'COMPLETED'] },
        }),
      }),
    );
    expect((await response.json()).auctions[0]).toMatchObject({
      id: 'sold',
      status: 'COMPLETED',
      currentBid: 120,
    });
  });

  it('lists active auctions, soonest-expiring first by default', async () => {
    mockedFindMany.mockResolvedValue([
      auctionRow({ id: 'late', expiresInMs: 9_000_000 }),
      auctionRow({ id: 'soon', expiresInMs: 60_000 }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ] as any);
    const res = await GET(new Request('http://localhost/api/auctions'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { auctions: Array<{ id: string }> };
    expect(body.auctions.map((row) => row.id)).toEqual(['soon', 'late']);
    expect(mockedFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ status: 'ACTIVE' }) }),
    );
  });

  it('passes rarity and search into the card filter', async () => {
    mockedFindMany.mockResolvedValue([]);
    await GET(new Request('http://localhost/api/auctions?rarity=RARE&q=lovelace'));
    expect(mockedFindMany.mock.calls[0]?.[0]?.where).toMatchObject({
      card: { rarity: 'RARE', id: { in: ['c-2', 'c-1'] } },
    });
  });

  it('ignores an unknown rarity instead of filtering everything out', async () => {
    mockedFindMany.mockResolvedValue([]);
    await GET(new Request('http://localhost/api/auctions?rarity=BOGUS'));
    const where = mockedFindMany.mock.calls[0]?.[0]?.where as Record<string, unknown>;
    expect(where).not.toHaveProperty('card');
  });

  it('says when lots wait to be closed, on the first page of the board only', async () => {
    mockedFindMany.mockResolvedValue([]);
    const due = vi.mocked(prisma.auction.findFirst);
    const read = async (query: string) =>
      (await GET(new Request(`http://localhost/api/auctions${query}`))).json();
    expect(await read('')).toEqual({ hasMore: false, auctions: [] });
    due.mockResolvedValueOnce({ id: 'late' } as never);
    expect(await read('')).toEqual({ hasMore: false, lotsDue: true, auctions: [] });
    due.mockClear();
    await read('?offset=60');
    await read('?id=a');
    expect(due).not.toHaveBeenCalled();
  });

  it('says when more lots wait, and serves them from an offset', async () => {
    mockedFindMany.mockResolvedValue([
      auctionRow({ id: 'a', expiresInMs: 1_000 }),
      auctionRow({ id: 'b', expiresInMs: 2_000 }),
      auctionRow({ id: 'c', expiresInMs: 3_000 }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ] as any);
    const page = async (offset: number) => {
      const res = await GET(new Request(`http://localhost/api/auctions?limit=2&offset=${offset}`));
      const body = (await res.json()) as { auctions: Array<{ id: string }>; hasMore: boolean };
      return { ids: body.auctions.map((row) => row.id), hasMore: body.hasMore };
    };
    expect(await page(0)).toEqual({ ids: ['a', 'b'], hasMore: true });
    expect(await page(2)).toEqual({ ids: ['c'], hasMore: false });
  });

  it('shows an automatic bid limit to its owner only', async () => {
    const row = { ...auctionRow(), proxyBidderId: 'me', proxyCeiling: 300 };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mockedFindMany.mockResolvedValue([row] as any);
    const limitFor = async (viewer: string) => {
      mockedUserId.mockResolvedValue(viewer);
      const res = await GET(new Request('http://localhost/api/auctions'));
      return ((await res.json()) as { auctions: Array<{ myMaxBid: number | null }> }).auctions[0]!
        .myMaxBid;
    };
    expect(await limitFor('me')).toBe(300);
    expect(await limitFor('rival')).toBeNull();
  });

  it('applies the price range and paginates after sorting', async () => {
    mockedFindMany.mockResolvedValue([
      auctionRow({ id: 'cheap', startingBid: 10 }),
      auctionRow({ id: 'rich', startingBid: 500 }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ] as any);
    const res = await GET(
      new Request('http://localhost/api/auctions?minPrice=100&maxPrice=1000&limit=1&offset=0'),
    );
    const body = (await res.json()) as { auctions: Array<{ id: string }> };
    expect(body.auctions.map((row) => row.id)).toEqual(['rich']);
  });
});

// ---------------------------------------------------------------------------
// POST /api/auctions
// ---------------------------------------------------------------------------

describe('POST /api/auctions', () => {
  it('requires sign-in', async () => {
    const res = await POST(postRequest('http://localhost/api/auctions', {}));
    expect(res.status).toBe(401);
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('rejects invalid JSON', async () => {
    mockedUserId.mockResolvedValue('seller-1');
    const res = await POST(
      new Request('http://localhost/api/auctions', { method: 'POST', body: '{oops' }),
    );
    expect(res.status).toBe(400);
  });

  it('rejects a body with no copy', async () => {
    mockedUserId.mockResolvedValue('seller-1');
    const res = await POST(postRequest('http://localhost/api/auctions', { startingBid: 50 }));
    expect(res.status).toBe(400);
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('accepts the startingPrice alias and creates at 201', async () => {
    mockedUserId.mockResolvedValue('seller-1');
    mockedCreate.mockResolvedValue({
      kind: 'ok',
      auction: {
        id: 'a-1',
        startingBid: 50,
        buyoutPrice: null,
        expiresAt: new Date('2026-10-10T12:00:00Z'),
        status: 'ACTIVE',
      },
      cap: 5,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    const res = await POST(
      postRequest('http://localhost/api/auctions', {
        userCardId: 'copy-1',
        startingPrice: 50,
        durationHours: 24,
      }),
    );
    expect(res.status).toBe(201);
    expect(mockedCreate).toHaveBeenCalledWith({
      sellerId: 'seller-1',
      userCardId: 'copy-1',
      startingPrice: 50,
      buyoutPrice: null,
      durationHours: 24,
    });
    const body = (await res.json()) as { auction: { id: string }; activeLimit: number };
    expect(body.auction.id).toBe('a-1');
    expect(body.activeLimit).toBe(5);
  });

  it('maps already_listed to 409 and capped to 403 with upgrade info', async () => {
    mockedUserId.mockResolvedValue('seller-1');
    mockedCreate.mockResolvedValue({ kind: 'already_listed' });
    expect(
      (
        await POST(
          postRequest('http://localhost/api/auctions', {
            userCardId: 'copy-1',
            startingBid: 50,
          }),
        )
      ).status,
    ).toBe(409);

    mockedCreate.mockResolvedValue({ kind: 'capped', cap: 5, activeCount: 5 });
    const capped = await POST(
      postRequest('http://localhost/api/auctions', {
        userCardId: 'copy-1',
        startingBid: 50,
      }),
    );
    expect(capped.status).toBe(403);
    expect(await capped.json()).toEqual(
      expect.objectContaining({ code: 'AUCTION_LIMIT', limit: 5, upgradeUrl: '/pro' }),
    );
  });

  it('returns a recoverable conflict for a favorite copy', async () => {
    mockedUserId.mockResolvedValue('seller-1');
    mockedCreate.mockResolvedValue({ kind: 'favorite_locked' });
    const res = await POST(
      postRequest('http://localhost/api/auctions', {
        userCardId: 'copy-1',
        startingBid: 50,
      }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      code: 'COPY_FAVORITED',
      error: 'Remove this card from favorites before listing it.',
    });
  });

  it('returns a specific conflict when a copy is fielded in battle', async () => {
    mockedUserId.mockResolvedValue('seller-1');
    mockedCreate.mockResolvedValue({ kind: 'battle_locked' } as never);
    const res = await POST(
      postRequest('http://localhost/api/auctions', {
        userCardId: 'copy-1',
        startingBid: 50,
      }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(
      expect.objectContaining({ code: 'COPY_IN_BATTLE', userCardId: 'copy-1' }),
    );
  });
});

// ---------------------------------------------------------------------------
// POST /api/auctions/[id]/bid
// ---------------------------------------------------------------------------

describe('POST /api/auctions/[id]/bid', () => {
  it('requires sign-in', async () => {
    const res = await postBid(
      postRequest('http://localhost/api/auctions/a-1/bid', {}),
      params('a-1'),
    );
    expect(res.status).toBe(401);
  });

  it('rejects a body auctionId that disagrees with the URL', async () => {
    mockedUserId.mockResolvedValue('bidder-1');
    const res = await postBid(
      postRequest('http://localhost/api/auctions/a-1/bid', { auctionId: 'a-2', amount: 60 }),
      params('a-1'),
    );
    expect(res.status).toBe(400);
    expect(mockedPlaceBid).not.toHaveBeenCalled();
  });

  it('rejects a body with neither amount nor buyout', async () => {
    mockedUserId.mockResolvedValue('bidder-1');
    const res = await postBid(
      postRequest('http://localhost/api/auctions/a-1/bid', {}),
      params('a-1'),
    );
    expect(res.status).toBe(400);
  });

  it('places a bid at 201', async () => {
    mockedUserId.mockResolvedValue('bidder-1');
    mockedPlaceBid.mockResolvedValue({
      kind: 'ok',
      auctionId: 'a-1',
      amount: 105,
      coinsRemaining: 895,
      outbidBidderId: null,
      extended: false,
      defended: false,
      leadingBid: 105,
      expiresAt: new Date('2026-12-20T00:00:00Z'),
    });
    const res = await postBid(
      postRequest('http://localhost/api/auctions/a-1/bid', { amount: 105 }),
      params('a-1'),
    );
    expect(res.status).toBe(201);
    expect(mockedPlaceBid).toHaveBeenCalledWith({
      auctionId: 'a-1',
      bidderId: 'bidder-1',
      amount: 105,
    });
  });

  it('maps too_low to 409 with the minimum and insufficient to 402', async () => {
    mockedUserId.mockResolvedValue('bidder-1');
    mockedPlaceBid.mockResolvedValue({ kind: 'too_low', minimum: 105 });
    const low = await postBid(
      postRequest('http://localhost/api/auctions/a-1/bid', { amount: 100 }),
      params('a-1'),
    );
    expect(low.status).toBe(409);
    expect(await low.json()).toEqual(
      expect.objectContaining({ code: 'BID_TOO_LOW', minimum: 105 }),
    );

    mockedPlaceBid.mockResolvedValue({ kind: 'insufficient', minimum: 105 });
    const broke = await postBid(
      postRequest('http://localhost/api/auctions/a-1/bid', { amount: 105 }),
      params('a-1'),
    );
    expect(broke.status).toBe(402);
  });

  it('refuses Buy now at 410 now that every lot is an auction', async () => {
    mockedUserId.mockResolvedValue('bidder-1');
    const res = await postBid(
      postRequest('http://localhost/api/auctions/a-1/bid', { buyout: true }),
      params('a-1'),
    );
    expect(res.status).toBe(410);
    expect(mockedBuyout).not.toHaveBeenCalled();
    expect(await res.json()).toEqual(expect.objectContaining({ code: 'BUY_NOW_RETIRED' }));
  });
});

// ---------------------------------------------------------------------------
// POST /api/auctions/[id]/cancel
// ---------------------------------------------------------------------------

describe('POST /api/auctions/[id]/cancel', () => {
  it('requires sign-in', async () => {
    const res = await postCancel(
      postRequest('http://localhost/api/auctions/a-1/cancel'),
      params('a-1'),
    );
    expect(res.status).toBe(401);
  });

  it('cancels an unbid listing at 200', async () => {
    mockedUserId.mockResolvedValue('seller-1');
    mockedCancel.mockResolvedValue({ kind: 'ok', auctionId: 'a-1' });
    const res = await postCancel(
      postRequest('http://localhost/api/auctions/a-1/cancel'),
      params('a-1'),
    );
    expect(res.status).toBe(200);
    expect(mockedCancel).toHaveBeenCalledWith({ auctionId: 'a-1', sellerId: 'seller-1' });
    expect(await res.json()).toEqual({ auctionId: 'a-1', status: 'CANCELLED' });
  });

  it("refuses a bid-on listing at 409 and another seller's listing at 403", async () => {
    mockedUserId.mockResolvedValue('seller-1');
    mockedCancel.mockResolvedValue({ kind: 'has_bids' });
    expect(
      (await postCancel(postRequest('http://localhost/api/auctions/a-1/cancel'), params('a-1')))
        .status,
    ).toBe(409);

    mockedCancel.mockResolvedValue({ kind: 'forbidden' });
    expect(
      (await postCancel(postRequest('http://localhost/api/auctions/a-1/cancel'), params('a-1')))
        .status,
    ).toBe(403);
  });
});
