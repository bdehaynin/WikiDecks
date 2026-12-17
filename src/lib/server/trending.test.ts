import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFeaturedFeed: vi.fn(),
  cardFindMany: vi.fn(),
  userCardFindMany: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/wikipedia', () => ({ getFeaturedFeed: mocks.getFeaturedFeed }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    card: { findMany: mocks.cardFindMany },
    userCard: { findMany: mocks.userCardFindMany },
  },
}));

import { getTrendingToday, resetTrendingCache, trendingCardsFor } from './trending';

const now = new Date('2026-12-16T03:00:00Z');
const entry = (title: string, rank: number, description = '') => ({
  title,
  displayTitle: title,
  description,
  views: 1000 - rank,
  rank,
});

beforeEach(() => {
  vi.clearAllMocks();
  resetTrendingCache();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('trending today', () => {
  it('falls back to the previous day when today has no list yet, and caches the day', async () => {
    mocks.getFeaturedFeed
      .mockResolvedValueOnce({ featured: null, mostRead: [] })
      .mockResolvedValueOnce({ featured: null, mostRead: [entry('Jupiter', 1)] });
    expect((await getTrendingToday(now)).map((a) => a.title)).toEqual(['Jupiter']);
    expect(mocks.getFeaturedFeed).toHaveBeenNthCalledWith(2, new Date('2026-12-15T03:00:00Z'));
    await getTrendingToday(now);
    expect(mocks.getFeaturedFeed).toHaveBeenCalledTimes(2);
  });

  it('is empty when Wikipedia is down', async () => {
    mocks.getFeaturedFeed.mockRejectedValue(new Error('offline'));
    expect(await getTrendingToday(now)).toEqual([]);
  });

  it('keeps only safe catalogue cards and marks the ones the player owns', async () => {
    mocks.getFeaturedFeed.mockResolvedValue({
      featured: null,
      mostRead: [entry('Jupiter', 1), entry('Chess', 2), entry('Not a card', 3)],
    });
    mocks.cardFindMany.mockResolvedValue([
      { id: 'c-1', wikiTitle: 'Jupiter' },
      { id: 'c-2', wikiTitle: 'Chess' },
    ]);
    mocks.userCardFindMany.mockResolvedValue([{ cardId: 'c-2' }]);
    const cards = await trendingCardsFor('u-1', 12, now);
    expect(cards.map((card) => [card.title, card.owned])).toEqual([
      ['Jupiter', false],
      ['Chess', true],
    ]);
    expect(mocks.cardFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ isSensitive: false }) }),
    );
  });
});

describe('trending today under a slow or failing feed', () => {
  it('does not ask again for ten minutes after a failure', async () => {
    mocks.getFeaturedFeed.mockRejectedValue(new Error('offline'));
    await getTrendingToday(now);
    await getTrendingToday(new Date(now.getTime() + 60_000));
    expect(mocks.getFeaturedFeed).toHaveBeenCalledTimes(1);
    mocks.getFeaturedFeed.mockResolvedValue({ featured: null, mostRead: [entry('Jupiter', 1)] });
    const later = await getTrendingToday(new Date(now.getTime() + 11 * 60_000));
    expect(later.map((a) => a.title)).toEqual(['Jupiter']);
  });

  it('answers empty when the feed is slow, and caches the list once it lands', async () => {
    vi.useFakeTimers();
    try {
      let resolve!: (value: unknown) => void;
      mocks.getFeaturedFeed.mockReturnValue(new Promise((done) => (resolve = done)));
      const first = getTrendingToday(now);
      await vi.advanceTimersByTimeAsync(2_600);
      expect(await first).toEqual([]);
      resolve({ featured: null, mostRead: [entry('Chess', 1)] });
      await vi.advanceTimersByTimeAsync(0);
      expect((await getTrendingToday(now)).map((a) => a.title)).toEqual(['Chess']);
    } finally {
      vi.useRealTimers();
    }
  });
});
