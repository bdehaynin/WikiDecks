import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getWikipediaArticleCount } from '@/lib/wikipedia';
import { getActiveSourceIndex } from '@/lib/server/catalogue-source-index';
import { GET } from './route';

vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/server/catalogue-browse', () => ({
  isCatalogueBrowseReady: vi.fn().mockResolvedValue(false),
}));
vi.mock('@/lib/wikipedia', () => ({ getWikipediaArticleCount: vi.fn() }));
vi.mock('@/lib/server/catalogue-source-index', () => ({
  getActiveSourceIndex: vi.fn().mockResolvedValue(null),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getActiveSourceIndex).mockResolvedValue(null);
});

describe('catalog source statistics', () => {
  it('exposes complete source rarity counts separately from minted cards on Preview', async () => {
    vi.mocked(getWikipediaArticleCount).mockResolvedValue(7_123_456);
    vi.mocked(getActiveSourceIndex).mockResolvedValue({
      id: 'snapshot',
      eligibleArticles: 6_000_000,
      chunkSize: 4096,
      counts: {
        COMMON: 4_000_000,
        PC: 1_000_000,
        RARE: 700_000,
        SUPER_RARE: 250_000,
        ULTRA_RARE: 47_000,
        LEGENDARY: 3000,
      },
      thresholds: [],
      windowStart: new Date('2026-09-01Z'),
      windowEnd: new Date('2026-09-30Z'),
    });
    const response = await GET();
    expect((await response.json()).index).toMatchObject({
      eligibleArticles: 6_000_000,
      countByRarity: { LEGENDARY: 3000 },
      windowEnd: '2026-09-30',
    });
    expect(response.headers.get('cache-control')).toContain('s-maxage=60,');
    vi.mocked(getWikipediaArticleCount).mockRejectedValue(new Error('Temporary site-count outage'));
    const availableIndex = await GET();
    expect(availableIndex.status).toBe(200);
    expect(await availableIndex.json()).toMatchObject({
      articleCount: null,
      index: { eligibleArticles: 6_000_000 },
    });
  });
  it('returns the upstream article count with shared daily caching', async () => {
    vi.mocked(getWikipediaArticleCount).mockResolvedValue(7_123_456);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ articleCount: 7_123_456 });
    expect(response.headers.get('cache-control')).toContain('s-maxage=86400');
  });

  it('does not cache failures or expose upstream internals', async () => {
    vi.mocked(getWikipediaArticleCount).mockRejectedValue(new Error('internal upstream failure'));
    const response = await GET();
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      error: 'Wikipedia statistics are temporarily unavailable.',
    });
  });
});
