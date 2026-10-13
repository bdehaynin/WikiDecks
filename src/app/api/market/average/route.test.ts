import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { GET } from './route';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    card: { findUnique: vi.fn() },
    marketSale: { aggregate: vi.fn() },
  },
}));

const mockedCard = vi.mocked(prisma.card.findUnique);
const mockedAggregate = vi.mocked(prisma.marketSale.aggregate);

describe('GET /api/market/average', () => {
  beforeEach(() => vi.clearAllMocks());

  it('requires a card id and verifies that the card exists', async () => {
    expect((await GET(new Request('http://localhost/api/market/average'))).status).toBe(400);
    mockedCard.mockResolvedValue(null);
    expect(
      (await GET(new Request('http://localhost/api/market/average?cardId=unknown'))).status,
    ).toBe(404);
    expect(mockedAggregate).not.toHaveBeenCalled();
  });

  it('returns only the rounded aggregate of completed market sales', async () => {
    mockedCard.mockResolvedValue({ id: 'card-1' } as never);
    mockedAggregate.mockResolvedValue({ _avg: { price: 127.5 }, _count: { _all: 4 } } as never);

    const response = await GET(new Request('http://localhost/api/market/average?cardId=card-1'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ cardId: 'card-1', count: 4, average: 128 });
    expect(mockedAggregate).toHaveBeenCalledWith({
      where: { cardId: 'card-1' },
      _avg: { price: true },
      _count: { _all: true },
    });
  });
});
