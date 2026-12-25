/**
 * app/api/auctions/[id]/bids/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for bid history: auth, id validation, 404s and the
 * newest-first mapping the history table reads directly.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { GET } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: { auction: { findUnique: vi.fn() }, bid: { findMany: vi.fn() } },
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedAuction = vi.mocked(prisma.auction.findUnique);
const mockedBids = vi.mocked(prisma.bid.findMany);

const BIDS = [
  {
    id: 'b-2',
    amount: 150,
    createdAt: new Date('2026-10-09T21:31:00.000Z'),
    bidder: { id: 'u-2', username: 'Rival', avatarCardId: null, avatarCard: null },
  },
  {
    id: 'b-1',
    amount: 120,
    createdAt: new Date('2026-10-09T20:02:00.000Z'),
    bidder: { id: 'u-3', username: 'Pal', avatarCardId: null, avatarCard: null },
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
  mockedAuction.mockResolvedValue({ id: 'a-1' } as never);
  mockedBids.mockResolvedValue(BIDS as never);
});

describe('GET /api/auctions/[id]/bids', () => {
  it('requires sign-in', async () => {
    expect(
      (await GET(new Request('http://localhost/x'), { params: Promise.resolve({ id: 'a-1' }) }))
        .status,
    ).toBe(401);
  });

  it('404s unknown auctions', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedAuction.mockResolvedValue(null);
    expect(
      (await GET(new Request('http://localhost/x'), { params: Promise.resolve({ id: 'nope' }) }))
        .status,
    ).toBe(404);
  });

  it('returns bids newest first with bidder names', async () => {
    mockedUserId.mockResolvedValue('u-1');
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'a-1' }),
    });
    expect(res.status).toBe(200);
    expect(mockedBids).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { auctionId: 'a-1' },
        orderBy: { createdAt: 'desc' },
      }),
    );
    expect(await res.json()).toEqual({
      auctionId: 'a-1',
      bids: [
        {
          id: 'b-2',
          amount: 150,
          bidder: 'Rival',
          bidderId: 'u-2',
          avatarCard: null,
          createdAt: '2026-10-09T21:31:00.000Z',
        },
        {
          id: 'b-1',
          amount: 120,
          bidder: 'Pal',
          bidderId: 'u-3',
          avatarCard: null,
          createdAt: '2026-10-09T20:02:00.000Z',
        },
      ],
    });
  });
});
