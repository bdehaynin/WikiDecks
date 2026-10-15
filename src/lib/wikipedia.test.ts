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
  getArticleEmbeddedImageFallback,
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

  it('uses an explicitly embedded article image when Wikimedia has no page image', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        const target = String(url);
        if (target.includes('/api/rest_v1/page/summary/')) return jsonResponse(summaryBody());
        if (target.includes('prop=pageimages')) return jsonResponse(pageImagesBody(null));
        if (target.includes('prop=images%7Crevisions')) {
          return jsonResponse({
            query: {
              pages: [
                {
                  pageid: 123,
                  title: 'Jazz Fallback',
                  images: [{ ns: 6, title: 'File:Jazz performance.jpg' }],
                  revisions: [
                    { slots: { main: { content: '[[File:Jazz performance.jpg|thumb]]' } } },
                  ],
                },
              ],
            },
          });
        }
        if (target.includes('prop=imageinfo')) {
          return jsonResponse({
            query: {
              pages: [
                {
                  pageid: 456,
                  title: 'File:Jazz performance.jpg',
                  imageinfo: [
                    {
                      url: 'https://upload.wikimedia.org/jazz-performance.jpg',
                      thumburl: 'https://upload.wikimedia.org/jazz-performance-1000.jpg',
                    },
                  ],
                },
              ],
            },
          });
        }
        throw new Error(`unexpected fetch: ${target}`);
      }),
    );

    const summary = await getArticleSummary('Jazz Embedded Fallback');
    expect(summary.imageUrl).toBe('https://upload.wikimedia.org/jazz-performance-1000.jpg');
    expect(summary.thumbnailUrl).toBe('https://upload.wikimedia.org/jazz-performance-1000.jpg');
  });

  it('rejects template-only maps and unrelated files as image fallbacks', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        const target = String(url);
        expect(target).toContain('prop=images%7Crevisions');
        return jsonResponse({
          query: {
            pages: [
              {
                pageid: 123,
                title: 'Article',
                images: [
                  { ns: 6, title: 'File:Location map.png' },
                  { ns: 6, title: 'File:Template decoration.jpg' },
                ],
                revisions: [
                  { slots: { main: { content: 'Article text with no file reference.' } } },
                ],
              },
            ],
          },
        });
      }),
    );

    await expect(getArticleEmbeddedImageFallback('Article')).resolves.toBeNull();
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
      return jsonResponse({
        query: { random: [{ title: 'Jazz' }, { title: '' }, { title: 'Ada' }] },
      });
    });
    vi.stubGlobal('fetch', fetch);

    await expect(fetchRandomTitles(3)).resolves.toEqual(['Jazz', 'Ada']);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('degrades to an empty list when the feed is bare', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ batchcomplete: true })),
    );
    await expect(fetchRandomTitles(4)).resolves.toEqual([]);
  });
});
