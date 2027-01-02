import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  card: vi.fn(),
  sales: vi.fn(),
  lots: vi.fn(),
  user: vi.fn(),
  session: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    card: { findUnique: mocks.card },
    marketSale: { findMany: mocks.sales },
    auction: { findMany: mocks.lots },
    user: { findUnique: mocks.user },
  },
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.session }));
import { GET } from './route';

const sale = (price: number, soldAt: string) => ({
  price,
  soldAt: new Date(soldAt),
  card: { displayTitle: 'Ada', wikiTitle: 'Ada', rarity: 'RARE' },
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.card.mockResolvedValue({ id: 'card-1', displayTitle: 'Ada', rarity: 'RARE' });
  mocks.lots.mockResolvedValue([]);
  mocks.sales.mockResolvedValue([sale(200, '2026-12-10'), sale(100, '2026-12-09')]);
});

describe('market price history', () => {
  it('serves per-card history to signed-out visitors', async () => {
    mocks.session.mockResolvedValue(null);
    const response = await GET(
      new Request('https://wiki-decks.com/api/market/history?cardId=card-1'),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.stats).toEqual({ count: 2, avgSold: 150, minSold: 100, maxSold: 200 });
    expect(body.points).toHaveLength(2);
    expect(mocks.user).not.toHaveBeenCalled();
  });

  it('says the price of the cheapest copy up for auction, if there is one', async () => {
    const read = async () =>
      (await GET(new Request('https://wiki-decks.com/api/market/history?cardId=card-1'))).json();
    mocks.lots.mockResolvedValue([
      { startingBid: 100, currentBid: 900 },
      { startingBid: 300, currentBid: 0 },
    ]);
    expect((await read()).onSale).toBe(300);
    mocks.lots.mockResolvedValue([]);
    expect((await read()).onSale).toBeNull();
    mocks.lots.mockRejectedValue(new Error('down'));
    expect(await read()).toMatchObject({ onSale: null, stats: { count: 2 } });
  });

  it('returns 404 for an unknown card', async () => {
    mocks.card.mockResolvedValue(null);
    const response = await GET(
      new Request('https://wiki-decks.com/api/market/history?cardId=missing'),
    );
    expect(response.status).toBe(404);
  });

  it('serves the global sales feed to everyone', async () => {
    mocks.session.mockResolvedValue(null);
    const response = await GET(new Request('https://wiki-decks.com/api/market/history?limit=5'));
    expect(response.status).toBe(200);
    expect(mocks.sales).toHaveBeenCalledWith(expect.objectContaining({ take: 5 }));
    expect(mocks.user).not.toHaveBeenCalled();
  });
});
