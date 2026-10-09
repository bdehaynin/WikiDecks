/**
 * app/api/catalog/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for catalogue paging: `limit` caps at 100 and `offset`
 * skips into the filtered set, so a 200+ catalogue is fully reachable.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { GET } from './route';

vi.mock('@/lib/prisma', () => ({
  prisma: { card: { findMany: vi.fn(), count: vi.fn(), groupBy: vi.fn() } },
}));

const mockedFind = vi.mocked(prisma.card.findMany);
const mockedCount = vi.mocked(prisma.card.count);
const mockedGroup = vi.mocked(prisma.card.groupBy);

beforeEach(() => {
  vi.clearAllMocks();
  mockedFind.mockResolvedValue([]);
  mockedCount.mockResolvedValue(0);
  mockedGroup.mockResolvedValue([]);
});

describe('GET /api/catalog paging', () => {
  it('skips by offset and caps the limit', async () => {
    await GET(new Request('http://localhost/api/catalog?limit=60&offset=120'));
    expect(mockedFind).toHaveBeenCalledWith(expect.objectContaining({ skip: 120, take: 60 }));
  });

  it('defaults to the first page', async () => {
    await GET(new Request('http://localhost/api/catalog'));
    expect(mockedFind).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 60 }));
  });

  it('clamps hostile offsets and oversized limits', async () => {
    await GET(new Request('http://localhost/api/catalog?limit=9999&offset=-5'));
    expect(mockedFind).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 100 }));
  });

  it('reports totals so clients know when to offer more', async () => {
    mockedFind.mockResolvedValue([]);
    mockedCount.mockResolvedValue(275);
    const res = await GET(new Request('http://localhost/api/catalog?limit=60&offset=240'));
    expect(await res.json()).toEqual(
      expect.objectContaining({ totalCount: 275, returnedCount: 0 }),
    );
  });
});
