/**
 * app/api/catalog/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for catalogue paging: `limit` caps at 100 and `offset`
 * skips into the filtered set, so a 200+ catalogue is fully reachable.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { searchWikipediaTitles } from '@/lib/wikipedia';
import { GET } from './route';

vi.mock('@/lib/prisma', () => ({
  prisma: { card: { findMany: vi.fn(), count: vi.fn(), groupBy: vi.fn() } },
}));
vi.mock('@/lib/wikipedia', () => ({ searchWikipediaTitles: vi.fn() }));

const mockedFind = vi.mocked(prisma.card.findMany);
const mockedCount = vi.mocked(prisma.card.count);
const mockedGroup = vi.mocked(prisma.card.groupBy);
const mockedSearch = vi.mocked(searchWikipediaTitles);

beforeEach(() => {
  vi.clearAllMocks();
  mockedFind.mockResolvedValue([]);
  mockedCount.mockResolvedValue(0);
  mockedGroup.mockResolvedValue([]);
  mockedSearch.mockResolvedValue([]);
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

describe('GET /api/catalog discovery', () => {
  it('suggests live titles when the local shelf runs thin', async () => {
    mockedFind.mockResolvedValue([]);
    mockedSearch.mockResolvedValue([
      { title: 'Ada Lovelace', description: 'Mathematician', url: 'https://x/wiki/Ada' },
      { title: 'Adaeze', description: '', url: '' },
    ]);
    const res = await GET(new Request('http://localhost/api/catalog?q=ada'));
    expect(mockedSearch).toHaveBeenCalledWith('ada', 5);
    expect(await res.json()).toEqual(
      expect.objectContaining({
        suggestions: [
          { title: 'Ada Lovelace', description: 'Mathematician', url: 'https://x/wiki/Ada' },
          { title: 'Adaeze', description: '', url: '' },
        ],
      }),
    );
  });

  it('filters suggestions already on the shelf and skips deep pages', async () => {
    mockedFind.mockResolvedValue([
      {
        wikiTitle: 'Ada Lovelace',
        displayTitle: 'Ada',
        snippet: '',
        imageUrl: null,
        pageUrl: null,
        rarity: 'COMMON',
        atk: 1,
        def: 1,
        pageviews: 1,
        categories: [],
      },
    ] as never);
    mockedSearch.mockResolvedValue([
      { title: 'Ada Lovelace', description: '', url: '' },
      { title: 'Adaeze', description: '', url: '' },
    ]);
    const res = await GET(new Request('http://localhost/api/catalog?q=ada'));
    expect(await res.json()).toEqual(
      expect.objectContaining({ suggestions: [{ title: 'Adaeze', description: '', url: '' }] }),
    );

    await GET(new Request('http://localhost/api/catalog?q=ada&offset=60'));
    expect(mockedSearch).toHaveBeenCalledTimes(1);
  });

  it('degrades to no suggestions instead of failing the catalogue', async () => {
    mockedFind.mockResolvedValue([]);
    mockedSearch.mockRejectedValue(new Error('upstream down'));
    const res = await GET(new Request('http://localhost/api/catalog?q=ada'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(expect.objectContaining({ suggestions: [] }));
  });
});
