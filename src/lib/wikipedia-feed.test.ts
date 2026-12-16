import { afterEach, describe, expect, it, vi } from 'vitest';

import { getFeaturedFeed } from './wikipedia';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getFeaturedFeed', () => {
  it('reads the featured article and most-read list for the UTC day', async () => {
    const fetch = vi.fn(async (url: string | URL) => {
      expect(String(url)).toMatch(/\/api\/rest_v1\/feed\/featured\/2026\/03\/04$/);
      return new Response(
        JSON.stringify({
          tfa: {
            title: "Halley's_Comet",
            normalizedtitle: 'Halley’s Comet',
            extract: 'A comet.',
          },
          mostread: {
            articles: [
              { title: 'Main_Page', views: 9_000_000, rank: 1 },
              { title: 'Ada_Lovelace', normalizedtitle: 'Ada Lovelace', views: 120_000, rank: 2 },
              { title: 'Special:Search', views: 50_000, rank: 3 },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetch);
    const feed = await getFeaturedFeed(new Date('2026-03-04T23:30:00Z'));
    expect(feed.featured).toEqual({
      title: "Halley's Comet",
      displayTitle: 'Halley’s Comet',
      extract: 'A comet.',
    });
    expect(feed.mostRead).toEqual([
      {
        title: 'Ada Lovelace',
        displayTitle: 'Ada Lovelace',
        description: '',
        views: 120_000,
        rank: 2,
      },
    ]);
  });
});
