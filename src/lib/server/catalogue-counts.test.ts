import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { catalogueRarityCounts, catalogueTotal } from './catalogue-counts';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    packDrawCounter: { findMany: vi.fn() },
    card: { groupBy: vi.fn() },
  },
}));

const counters = vi.mocked(prisma.packDrawCounter.findMany);
const groupBy = vi.mocked(prisma.card.groupBy);

beforeEach(() => vi.clearAllMocks());

describe('catalogueRarityCounts', () => {
  it('reads the pack-draw counters instead of counting cards', async () => {
    counters.mockResolvedValue([
      { rarity: 'COMMON', nextSlot: 70 },
      { rarity: 'LEGENDARY', nextSlot: 2 },
    ] as never);
    await expect(catalogueRarityCounts()).resolves.toMatchObject({
      COMMON: 70,
      LEGENDARY: 2,
      RARE: 0,
    });
    await expect(catalogueTotal()).resolves.toBe(72);
    expect(groupBy).not.toHaveBeenCalled();
  });

  it('counts the cards when the counters were never filled', async () => {
    counters.mockResolvedValue([{ rarity: 'COMMON', nextSlot: 0 }] as never);
    groupBy.mockResolvedValue([{ rarity: 'RARE', _count: { rarity: 5 } }] as never);
    await expect(catalogueRarityCounts()).resolves.toMatchObject({ RARE: 5, COMMON: 0 });
  });
});
