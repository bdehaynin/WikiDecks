/**
 * lib/wikipedia.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the page-image fallback: when the Page Summary carries no
 * lead image, the MediaWiki Action API supplies the first body image;
 * failures degrade to null art instead of failing card generation.
 *
 * `fetch` is stubbed per test and titles are unique per case, so the
 * module's URL cache never leaks between tests.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  fetchRandomTitles,
  getCardProfile,
  getArticleSummary,
  getFilePageCategories,
  getImageFileCategories,
  getPageImageFallback,
  searchWikipediaTitles,
} from './wikipedia';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function summaryBody(overrides: Record<string, unknown> = {}) {
  return {
    title: 'Jazz',
    displaytitle: 'Jazz',
    description: 'Music genre.',
    extract: 'Jazz is …',
    content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Jazz' } },
    ...overrides,
  };
}

function pageImagesBody(source: string | null) {
  return {
    batchcomplete: true,
    query: {
      pages: [
        source === null
          ? { pageid: 123, title: 'Imageless' }
          : {
              pageid: 123,
              title: 'Jazz',
              thumbnail: { source, width: 1000, height: 600 },
              pageimage: 'Jazz.jpg',
            },
      ],
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getArticleSummary', () => {
  it('uses the lead image and never calls the fallback', async () => {
    const fetch = vi.fn(async (url: string | URL) => {
      const target = String(url);
      if (target.includes('/api/rest_v1/page/summary/')) {
        return jsonResponse(
          summaryBody({
            thumbnail: { source: 'https://upload.wikimedia.org/lead.jpg' },
            originalimage: { source: 'https://upload.wikimedia.org/lead-full.jpg' },
          }),
        );
      }
      throw new Error(`unexpected fetch: ${target}`);
    });
    vi.stubGlobal('fetch', fetch);

    const summary = await getArticleSummary('Lead Imaged');
    expect(summary.imageUrl).toBe('https://upload.wikimedia.org/lead-full.jpg');
    expect(summary.thumbnailUrl).toBe('https://upload.wikimedia.org/lead.jpg');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('falls back to the Action API when the summary has no image', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        const target = String(url);
        calls.push(target);
        if (target.includes('/api/rest_v1/page/summary/')) return jsonResponse(summaryBody());
        if (target.includes('w/api.php')) {
          expect(target).toContain('prop=pageimages');
          expect(target).toContain('pithumbsize=1000');
          return jsonResponse(pageImagesBody('https://upload.wikimedia.org/body.jpg'));
        }
        throw new Error(`unexpected fetch: ${target}`);
      }),
    );

    const summary = await getArticleSummary('Jazz Fallback');
    expect(summary.imageUrl).toBe('https://upload.wikimedia.org/body.jpg');
    expect(summary.thumbnailUrl).toBe('https://upload.wikimedia.org/body.jpg');
    expect(calls).toHaveLength(2);
  });

  it('degrades to null art when the fallback also finds nothing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        const target = String(url);
        if (target.includes('/api/rest_v1/page/summary/')) return jsonResponse(summaryBody());
        return jsonResponse(pageImagesBody(null));
      }),
    );

    const summary = await getArticleSummary('Imageless Fallback');
    expect(summary.imageUrl).toBeNull();
    expect(summary.thumbnailUrl).toBeNull();
  });
});

describe('getPageImageFallback', () => {
  it('returns null instead of throwing when the lookup fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );
    await expect(getPageImageFallback('Unreachable')).resolves.toBeNull();
  });
});

describe('getFilePageCategories', () => {
  function fileCategoriesBody(categories: string[]) {
    return {
      batchcomplete: true,
      query: {
        pages: [
          {
            pageid: 2597825,
            ns: 6,
            title: 'File:Some-image.jpg',
            categories: categories.map((title) => ({ ns: 14, title: `Category:${title}` })),
          },
        ],
      },
    };
  }

  function missingFileBody() {
    return {
      batchcomplete: true,
      query: { pages: [{ ns: 6, title: 'File:Some-image.jpg', missing: true }] },
    };
  }

  it('reads Commons file-page categories with the prefix stripped', async () => {
    const fetch = vi.fn(async (url: string | URL) => {
      const target = String(url);
      expect(target).toContain('commons.wikimedia.org');
      expect(target).toContain('prop=categories');
      expect(target).toContain('File%3ASome-image.jpg');
      return jsonResponse(fileCategoriesBody(['Erotic art', 'Self-published work']));
    });
    vi.stubGlobal('fetch', fetch);

    await expect(getFilePageCategories('Some-image.jpg')).resolves.toEqual([
      'Erotic art',
      'Self-published work',
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('falls back to the local wiki when Commons has no such file page', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        const target = String(url);
        calls.push(target);
        if (target.includes('commons.wikimedia.org')) return jsonResponse(missingFileBody());
        expect(target).toContain('en.wikipedia.org');
        return jsonResponse(fileCategoriesBody(['Fair use images']));
      }),
    );

    await expect(getFilePageCategories('Local-only.png')).resolves.toEqual(['Fair use images']);
    expect(calls).toHaveLength(2);
  });

  it('returns [] when the file page is missing everywhere', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(missingFileBody())),
    );
    await expect(getFilePageCategories('Ghost-image.png')).resolves.toEqual([]);
  });

  it('returns [] instead of throwing when the lookup fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );
    await expect(getFilePageCategories('Unreachable.jpg')).resolves.toEqual([]);
  });

  it('serves repeat lookups from the cache', async () => {
    const fetch = vi.fn(async () => jsonResponse(fileCategoriesBody(['Maps'])));
    vi.stubGlobal('fetch', fetch);

    await expect(getFilePageCategories('Cached-map.png')).resolves.toEqual(['Maps']);
    await expect(getFilePageCategories('Cached-map.png')).resolves.toEqual(['Maps']);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('getImageFileCategories', () => {
  it('skips the lookup without art or with an artwork override', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('must not fetch');
    });
    vi.stubGlobal('fetch', fetch);

    await expect(
      getImageFileCategories({ pageImageFileName: null, isCustomArtwork: false }),
    ).resolves.toEqual([]);
    await expect(
      getImageFileCategories({ pageImageFileName: 'Jazz.jpg', isCustomArtwork: true }),
    ).resolves.toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('searchWikipediaTitles', () => {
  function opensearchBody(
    titles: string[],
    descriptions: string[] = [],
    urls: string[] = [],
  ): unknown {
    return [
      'ada',
      titles,
      titles.map((_, i) => descriptions[i] ?? ''),
      titles.map((_, i) => urls[i] ?? ''),
    ];
  }

  it('maps titles, descriptions and urls', async () => {
    const fetch = vi.fn(async (url: string | URL) => {
      const target = String(url);
      expect(target).toContain('action=opensearch');
      expect(target).toContain('namespace=0');
      return jsonResponse(opensearchBody(['Ada Lovelace'], ['Mathematician'], ['https://x/wiki']));
    });
    vi.stubGlobal('fetch', fetch);

    await expect(searchWikipediaTitles('ada')).resolves.toEqual([
      { title: 'Ada Lovelace', description: 'Mathematician', url: 'https://x/wiki' },
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('caps the limit and never fetches empty queries', async () => {
    const fetch = vi.fn(async (_url: string | URL) => jsonResponse(opensearchBody([])));
    vi.stubGlobal('fetch', fetch);

    await expect(searchWikipediaTitles('   ')).resolves.toEqual([]);
    await searchWikipediaTitles('adax', 999);
    const target = String(fetch.mock.calls[0]?.[0] ?? '');
    expect(target).toContain('limit=10');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('drops blank titles', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(opensearchBody(['', 'Ada']))),
    );
    await expect(searchWikipediaTitles('adaq')).resolves.toEqual([
      { title: 'Ada', description: '', url: '' },
    ]);
  });
});

describe('fetchRandomTitles', () => {
  it('returns main-namespace random titles, capped', async () => {
    const fetch = vi.fn(async (url: string | URL) => {
      const target = String(url);
      expect(target).toContain('list=random');
      expect(target).toContain('rnnamespace=0');
      expect(target).toContain('rnfilterredir=nonredirects');
      return jsonResponse({
        query: { random: [{ title: 'Jazz' }, { title: '' }, { title: 'Ada' }] },
      });
    });
    vi.stubGlobal('fetch', fetch);

    await expect(fetchRandomTitles(3)).resolves.toEqual(['Jazz', 'Ada']);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('fetches a fresh random batch for each call instead of caching one batch', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ query: { random: [{ title: 'First page' }] } }))
      .mockResolvedValueOnce(jsonResponse({ query: { random: [{ title: 'Second page' }] } }));
    vi.stubGlobal('fetch', fetch);

    await expect(fetchRandomTitles(1)).resolves.toEqual(['First page']);
    await expect(fetchRandomTitles(1)).resolves.toEqual(['Second page']);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('degrades to an empty list when the feed is bare', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ batchcomplete: true })),
    );
    await expect(fetchRandomTitles(4)).resolves.toEqual([]);
  });
});

describe('versioned card stats', () => {
  it('uses revision bytes and the same revision quality prediction', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        const target = String(url);
        if (target.includes('/w/api.php')) {
          expect(new URL(target).searchParams.get('rvprop')).toContain('ids');
          return jsonResponse({
            query: {
              pages: [
                {
                  pageid: 421,
                  title: 'Stat integration',
                  ns: 0,
                  length: 999999,
                  revisions: [{ revid: 242, size: 10000, slots: { main: { content: 'Example' } } }],
                },
              ],
            },
          });
        }
        if (target.includes('articlequality:predict')) {
          expect(JSON.parse(String(init?.body))).toEqual({ rev_id: 242 });
          return jsonResponse({
            enwiki: {
              scores: { 242: { articlequality: { score: { probability: { GA: 0.2, FA: 0.3 } } } } },
            },
          });
        }
        if (target.includes('/pageviews/'))
          return jsonResponse({
            items: [{ article: 'Stat_integration', views: 10000, timestamp: '2026101100' }],
          });
        if (target.includes('/page/summary/'))
          return jsonResponse(
            summaryBody({
              title: 'Stat integration',
              thumbnail: { source: 'https://upload.wikimedia.org/example.jpg' },
            }),
          );
        throw Error('Unexpected request ' + target);
      }),
    );
    const profile = await getCardProfile('Stat integration');
    expect(profile).toMatchObject({
      atk: 4800,
      def: 6598,
      qScore: 50,
      revisionId: 242,
      qualitySource: 'enwiki-articlequality:GA+FA',
    });
    expect(profile.metrics.sizeBytes).toBe(10000);
  });
});
