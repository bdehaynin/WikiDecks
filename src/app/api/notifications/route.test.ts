/**
 * app/api/notifications/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the bell feed: guest empty state, outbid detection
 * (latest-bid-per-auction, only lost leads) and request/trade aggregation.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { GET } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    bid: { findMany: vi.fn() },
    friendship: { findMany: vi.fn() },
    trade: { findMany: vi.fn() },
  },
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedBids = vi.mocked(prisma.bid.findMany);
const mockedFriendships = vi.mocked(prisma.friendship.findMany);
const mockedTrades = vi.mocked(prisma.trade.findMany);

function auctionBid(
  auctionId: string,
  amount: number,
  highestBidderId: string | null,
  title: string,
) {
  return {
    amount,
    createdAt: new Date('2026-10-08T12:00:00Z'),
    auction: {
      id: auctionId,
      currentBid: amount + 10,
      highestBidderId,
      expiresAt: new Date('2026-10-09T12:00:00Z'),
      userCard: { card: { displayTitle: title } },
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
  mockedBids.mockResolvedValue([]);
  mockedFriendships.mockResolvedValue([]);
  mockedTrades.mockResolvedValue([]);
});

describe('GET /api/notifications', () => {
  it('returns an empty feed for guests', async () => {
    const res = await GET();
    expect(await res.json()).toEqual({ notifications: [] });
    expect(mockedBids).not.toHaveBeenCalled();
  });

  it('notifies only lost leads, newest first', async () => {
    mockedUserId.mockResolvedValue('u-me');
    mockedBids.mockResolvedValue([
      auctionBid('a-out', 100, 'u-rival', 'Lost Card'),
      auctionBid('a-mine', 200, 'u-me', 'My Card'),
      // Fixtures carry the route's selection only; the mock is model-typed.
    ] as never);
    mockedFriendships.mockResolvedValue([
      { id: 'f-1', createdAt: new Date('2026-10-08T13:00:00Z'), requester: { username: 'Pal' } },
    ] as never);
    mockedTrades.mockResolvedValue([
      {
        id: 't-1',
        createdAt: new Date('2026-10-08T11:00:00Z'),
        sender: { username: 'Trader' },
        _count: { offeredCards: 2 },
      },
    ] as never);

    const res = await GET();
    const body = (await res.json()) as {
      notifications: Array<{ id: string; kind: string; href: string }>;
    };
    expect(body.notifications.map((item) => item.id)).toEqual([
      'friend:f-1',
      'outbid:a-out',
      'trade:t-1',
    ]);
    expect(body.notifications.find((item) => item.id === 'outbid:a-out')?.href).toBe('/auctions');
  });
});
