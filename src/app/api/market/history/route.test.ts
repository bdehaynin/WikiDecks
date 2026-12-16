import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  card: vi.fn(),
  sales: vi.fn(),
  user: vi.fn(),
  session: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    card: { findUnique: mocks.card },
    marketSale: { findMany: mocks.sales },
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

  it('serves per-card history to FREE players', async () => {
    mocks.session.mockResolvedValue('user');
    mocks.user.mockResolvedValue({ subscriptionTier: 'FREE', subscriptionExpiresAt: null });
    const response = await GET(
      new Request('https://wiki-decks.com/api/market/history?cardId=card-1'),
    );
    expect(response.status).toBe(200);
  });

  it('returns 404 for an unknown card', async () => {
    mocks.card.mockResolvedValue(null);
    const response = await GET(
      new Request('https://wiki-decks.com/api/market/history?cardId=missing'),
    );
    expect(response.status).toBe(404);
  });

  it('keeps the global sales feed for PRO members', async () => {
    mocks.session.mockResolvedValue('user');
    mocks.user.mockResolvedValue({ subscriptionTier: 'FREE', subscriptionExpiresAt: null });
    const free = await GET(new Request('https://wiki-decks.com/api/market/history'));
    expect(free.status).toBe(403);
    expect((await free.json()).code).toBe('PRO_REQUIRED');

    mocks.session.mockResolvedValue(null);
    const anonymous = await GET(new Request('https://wiki-decks.com/api/market/history'));
    expect(anonymous.status).toBe(401);

    mocks.session.mockResolvedValue('user');
    mocks.user.mockResolvedValue({
      subscriptionTier: 'PRO',
      subscriptionExpiresAt: new Date(Date.now() + 86_400_000),
    });
    const pro = await GET(new Request('https://wiki-decks.com/api/market/history'));
    expect(pro.status).toBe(200);
  });
});
