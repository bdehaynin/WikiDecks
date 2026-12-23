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
import { SEARCH_COUNT_CAP } from '@/lib/catalogue-search';
import { getCurrentUserId } from '@/lib/auth/session';
import { catalogueRarityCounts } from '@/lib/server/catalogue-counts';
import { countUnplayableWishes, linkWishlistCards } from '@/lib/server/wishlist-links';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    card: { findMany: vi.fn(), count: vi.fn(), groupBy: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));
vi.mock('@/lib/wikipedia', () => ({ searchWikipediaTitles: vi.fn() }));
vi.mock('@/lib/server/catalogue-counts', () => ({ catalogueRarityCounts: vi.fn() }));
vi.mock('@/lib/server/wishlist-links', () => ({
  linkWishlistCards: vi.fn(),
  countUnplayableWishes: vi.fn(),
}));

const mockedFind = vi.mocked(prisma.card.findMany);
const mockedRaw = vi.mocked(prisma.$queryRaw);
const mockedCount = vi.mocked(prisma.card.count);
const mockedGroup = vi.mocked(prisma.card.groupBy);
const mockedSearch = vi.mocked(searchWikipediaTitles);
const mockedCounters = vi.mocked(catalogueRarityCounts);
const noCards = { COMMON: 0, PC: 0, RARE: 0, SUPER_RARE: 0, ULTRA_RARE: 0, LEGENDARY: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  mockedFind.mockResolvedValue([]);
  mockedRaw.mockResolvedValue([]);
  mockedCount.mockResolvedValue(0);
  mockedGroup.mockResolvedValue([]);
  mockedSearch.mockResolvedValue([]);
  mockedCounters.mockResolvedValue(noCards);
  vi.mocked(linkWishlistCards).mockResolvedValue(0);
  vi.mocked(countUnplayableWishes).mockResolvedValue(0);
});

describe('GET /api/catalog wishlist filter', () => {
  it('links title-only wishes to their cards before filtering and reports the rest', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue('user-1');
    vi.mocked(countUnplayableWishes).mockResolvedValue(42);
    const response = await GET(new Request('http://localhost/api/catalog?wishlistOnly=1'));
    expect(linkWishlistCards).toHaveBeenCalledWith({ userId: 'user-1' });
    expect(vi.mocked(linkWishlistCards).mock.invocationCallOrder[0]).toBeLessThan(
      mockedFind.mock.invocationCallOrder[0]!,
    );
    expect(await response.json()).toEqual(expect.objectContaining({ wishlistUnplayable: 42 }));
  });

  it('still answers when linking fails', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue('user-1');
    vi.mocked(linkWishlistCards).mockRejectedValueOnce(new Error('db down'));
    const response = await GET(new Request('http://localhost/api/catalog?wishlistOnly=1'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(expect.objectContaining({ wishlistUnplayable: 0 }));
  });

  it('leaves the public catalog alone', async () => {
    const response = await GET(new Request('http://localhost/api/catalog?q=moon'));
    expect(linkWishlistCards).not.toHaveBeenCalled();
    expect(await response.json()).not.toHaveProperty('wishlistUnplayable');
  });
});

describe('GET /api/catalog paging', () => {
  it('groups counts using the same name, rarity, and wishlist filters as the card grid', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue('user-1');
    mockedCount.mockResolvedValue(2);
    mockedGroup.mockResolvedValue([{ rarity: 'LEGENDARY', _count: { rarity: 2 } }] as never);
    const response = await GET(
      new Request('http://localhost/api/catalog?q=moon&rarities=LEGENDARY&wishlistOnly=1'),
    );
    expect(mockedGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          rarity: { in: ['LEGENDARY'] },
          profileWantedBy: { some: { userId: 'user-1' } },
          OR: expect.any(Array),
        },
      }),
    );
    expect(mockedGroup.mock.calls[0]?.[0]?.where).toEqual(mockedFind.mock.calls[0]?.[0]?.where);
    expect(await response.json()).toEqual(
      expect.objectContaining({
        totalCount: 2,
        countByRarity: { COMMON: 0, PC: 0, RARE: 0, SUPER_RARE: 0, ULTRA_RARE: 0, LEGENDARY: 2 },
      }),
    );
  });
  it('applies wishlist membership for the authenticated user, inclusive rarity filters, and stable stat ordering', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue('user-1');
    await GET(
      new Request(
        'http://localhost/api/catalog?wishlistOnly=1&rarities=RARE,LEGENDARY&sort=atk-desc',
      ),
    );
    expect(mockedFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          rarity: { in: ['RARE', 'LEGENDARY'] },
          profileWantedBy: { some: { userId: 'user-1' } },
        },
        orderBy: [{ atk: 'desc' }, { id: 'asc' }],
        select: expect.not.objectContaining({ extract: true }),
      }),
    );
    expect(mockedSearch).not.toHaveBeenCalled();
  });

  it('rejects an unauthenticated wishlist filter instead of leaking another user list', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    const response = await GET(new Request('http://localhost/api/catalog?wishlistOnly=1'));
    expect(response.status).toBe(401);
    expect(mockedFind).not.toHaveBeenCalled();
  });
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

  it('reports totals from the counters, never counting every card', async () => {
    mockedFind.mockResolvedValue([]);
    mockedCounters.mockResolvedValue({ ...noCards, COMMON: 200, RARE: 75 });
    const res = await GET(new Request('http://localhost/api/catalog?limit=60&offset=240'));
    expect(await res.json()).toEqual(
      expect.objectContaining({ totalCount: 275, returnedCount: 0, totalCountCapped: false }),
    );
    expect(mockedCount).not.toHaveBeenCalled();
    expect(mockedGroup).not.toHaveBeenCalled();
  });

  it('keeps only the selected rarities when totalling from the counters', async () => {
    mockedCounters.mockResolvedValue({ ...noCards, COMMON: 200, RARE: 75 });
    const res = await GET(new Request('http://localhost/api/catalog?rarities=RARE'));
    expect(await res.json()).toEqual(expect.objectContaining({ totalCount: 75 }));
  });

  it('stops counting a broad search at the cap', async () => {
    mockedRaw.mockResolvedValue(
      Array.from({ length: SEARCH_COUNT_CAP + 1 }, () => ({ rarity: 'COMMON' })),
    );
    const res = await GET(new Request('http://localhost/api/catalog?q=the'));
    expect(await res.json()).toEqual(
      expect.objectContaining({ totalCount: SEARCH_COUNT_CAP, totalCountCapped: true }),
    );
    expect(mockedCount).not.toHaveBeenCalled();
  });

  it('sorts the few cards of a rare tier itself, and keeps their order', async () => {
    mockedCounters.mockResolvedValue({ ...noCards, COMMON: 1_800_000, LEGENDARY: 5_000 });
    mockedRaw.mockResolvedValue([{ id: 'b' }, { id: 'a' }]);
    mockedFind.mockResolvedValue([
      { id: 'a', wikiTitle: 'A', rarity: 'LEGENDARY' },
      { id: 'b', wikiTitle: 'B', rarity: 'LEGENDARY' },
    ] as never);
    const res = await GET(
      new Request('http://localhost/api/catalog?rarities=LEGENDARY&sort=atk-asc'),
    );
    const body = (await res.json()) as { cards: Array<{ id: string }> };
    expect(body.cards.map((card) => card.id)).toEqual(['b', 'a']);

    mockedRaw.mockClear();
    await GET(new Request('http://localhost/api/catalog?rarities=COMMON&sort=atk-asc'));
    expect(mockedRaw).not.toHaveBeenCalled();
  });

  it('matches title starts for one- and two-letter searches', async () => {
    await GET(new Request('http://localhost/api/catalog?q=ad'));
    expect(mockedFind.mock.calls[0]?.[0]?.where).toEqual({
      OR: [
        { displayTitle: { startsWith: 'ad', mode: 'insensitive' } },
        { wikiTitle: { startsWith: 'ad', mode: 'insensitive' } },
      ],
    });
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
