import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  sales: vi.fn(),
  auctionSales: vi.fn(),
  user: vi.fn(),
  session: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: mocks.query,
    auction: { findMany: mocks.auctionSales },
    marketSale: { findMany: mocks.sales },
    user: { findUnique: mocks.user },
  },
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.session }));
import { GET } from './route';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue('user');
  mocks.user.mockResolvedValue({
    subscriptionTier: 'PRO',
    subscriptionExpiresAt: new Date(Date.now() + 86_400_000),
  });
  mocks.query.mockResolvedValueOnce([{ rarity: 'COMMON', count: 500, floor: 10, endingSoon: 30 }]);
  mocks.sales.mockResolvedValue([]);
});

describe('market statistics', () => {
  it('returns bounded aggregate rows for a public summary', async () => {
    const response = await GET(new Request('https://wiki-decks.com/api/market/stats'));
    const body = await response.json();
    expect(body.summary).toMatchObject({
      activeListings: 500,
      endingSoon: 30,
      countByRarity: { COMMON: 500 },
      floorByRarity: { COMMON: 10 },
    });
    expect(mocks.query).toHaveBeenCalledOnce();
    expect(mocks.sales).not.toHaveBeenCalled();
  });

  it('computes the full window independently from the twenty recent sales', async () => {
    mocks.query.mockResolvedValueOnce([
      { rarity: 'RARE', count: 145, avgSold: 100, minSold: 5, maxSold: 400 },
    ]);
    mocks.sales.mockResolvedValue([
      {
        price: 400,
        soldAt: new Date('2026-10-12'),
        card: { displayTitle: 'Example', wikiTitle: 'Example', rarity: 'RARE' },
      },
    ]);
    const response = await GET(new Request('https://wiki-decks.com/api/market/stats?detail=1'));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.detail.salesCount).toBe(145);
    expect(body.detail.byRarity.RARE).toEqual({
      count: 145,
      avgSold: 100,
      minSold: 5,
      maxSold: 400,
    });
    expect(body.detail.recentSales).toHaveLength(1);
    expect(mocks.sales).toHaveBeenCalledWith(expect.objectContaining({ take: 20 }));
    const [strings, since] = mocks.query.mock.calls[1]!;
    expect(strings.join('?')).toContain('FROM market_sales ms');
    expect(strings.join('?')).toContain('AVG(ms.price)');
    expect(strings.join('?')).not.toContain('a."currentBid"');
    expect(strings.join('?')).toContain('GROUP BY c.rarity');
    expect(since).toBeInstanceOf(Date);
    expect(mocks.auctionSales).not.toHaveBeenCalled();
  });

  it('serves the 30-day detail to signed-out and FREE players', async () => {
    mocks.session.mockResolvedValue(null);
    mocks.user.mockResolvedValue({ subscriptionTier: 'FREE', subscriptionExpiresAt: null });
    mocks.query.mockResolvedValueOnce([]);
    const response = await GET(new Request('https://wiki-decks.com/api/market/stats?detail=1'));
    expect(response.status).toBe(200);
    expect((await response.json()).detail.windowDays).toBe(30);
    expect(mocks.user).not.toHaveBeenCalled();
  });
});
