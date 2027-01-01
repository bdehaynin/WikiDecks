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
  getArticleExtracts,
  getCardProfile,
  getArticleSummary,
  getFileArtworkBatch,
  getFilePageCategories,
  getImageFileCategories,
  getPageImageFallback,
  getPageviewSummary,
  searchWikipediaTitles,
  getWikipediaArticleCount,
  getWikidataArtwork,
  WikipediaNotFoundError,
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

function articleFilesBody(
  titles: string[],
  content = titles.map((title) => `[[${title}]]`).join('\n'),
) {
  return {
    query: {
      pages: [
        {
          images: titles.map((title) => ({ title })),
          revisions: [{ slots: { main: { content } } }],
        },
      ],
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getWikipediaArticleCount', () => {
  it('uses content articles rather than all pages', async () => {
    const fetch = vi.fn(async (url: string | URL) => {
      const params = new URL(String(url)).searchParams;
      expect(params.get('meta')).toBe('siteinfo');
      expect(params.get('siprop')).toBe('statistics');
      return jsonResponse({ query: { statistics: { articles: 7_123_456, pages: 65_000_000 } } });
    });
    vi.stubGlobal('fetch', fetch);
    expect(await getWikipediaArticleCount()).toBe(7_123_456);
  });

  it('rejects missing or invalid article counts instead of inventing a total', async () => {
    for (const articles of [undefined, -1, 2.5, '7123456', 0]) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => jsonResponse({ query: { statistics: { articles } } })),
      );
      await expect(getWikipediaArticleCount()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    }
  });
});

describe('getArticleExtracts', () => {
  it('reads many leads in one call and files them under the titles asked for', async () => {
    const fetch = vi.fn(async (_url: string | URL) =>
      jsonResponse({
        query: {
          normalized: [{ from: 'IPhone', to: 'iPhone lead' }],
          redirects: [{ from: 'USA lead', to: 'United States lead' }],
          pages: [
            { title: 'United States lead', extract: ' A country. ' },
            { title: 'iPhone lead', extract: 'A phone.' },
            { title: 'Gone lead', missing: true },
          ],
        },
      }),
    );
    vi.stubGlobal('fetch', fetch);
    await expect(
      getArticleExtracts(['USA lead', 'iPhone', 'Gone lead', 'Unanswered lead']),
    ).resolves.toEqual({ 'USA lead': 'A country.', iPhone: 'A phone.', 'Gone lead': '' });
    expect(fetch).toHaveBeenCalledTimes(1);
    const params = new URL(String(fetch.mock.calls[0]![0])).searchParams;
    expect(params.get('titles')).toBe('USA lead|IPhone|Gone lead|Unanswered lead');
    expect(params.get('exlimit')).toBe('20');
  });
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

  it('rejects UI chrome in lead and PageImages art, then selects a real article photo', async () => {
    const fetch = vi.fn(async (url: string | URL) => {
      const target = String(url);
      if (target.includes('/page/summary/'))
        return jsonResponse(
          summaryBody({
            thumbnail: { source: 'https://upload.wikimedia.org/Blue_pencil.svg' },
          }),
        );
      const params = new URL(target).searchParams;
      if (params.get('prop') === 'pageimages')
        return jsonResponse(pageImagesBody('https://upload.wikimedia.org/Disambig_gray.svg'));
      if (params.get('prop') === 'images|revisions') {
        expect(params.get('imlimit')).toBe('max');
        return jsonResponse(
          articleFilesBody(
            [
              'File:OOjs_UI_icon_edit.svg',
              'File:Flag_of_Canada.svg',
              'File:Article_photo.jpg',
              'File:Audio.ogg',
              'File:Delphi Platon statue 1.jpg',
            ],
            '[[File:OOjs_UI_icon_edit.svg]] [[File:Flag_of_Canada.svg]] [[File:Article_photo.jpg]] [[File:Audio.ogg]] {{Educationist-stub}}',
          ),
        );
      }
      if (params.get('prop') === 'imageinfo') {
        expect(params.get('iiurlwidth')).toBe('1000');
        expect(params.get('titles')).toBe('File:Article_photo.jpg|File:Flag_of_Canada.svg');
        // MediaWiki response order must not override our preference order.
        return jsonResponse({
          query: {
            pages: [
              {
                title: 'File:Flag_of_Canada.svg',
                imageinfo: [
                  { mime: 'image/svg+xml', thumburl: 'https://upload.wikimedia.org/flag.svg.png' },
                ],
              },
              {
                title: 'File:Article_photo.jpg',
                imageinfo: [
                  {
                    mime: 'image/jpeg',
                    thumburl: 'https://upload.wikimedia.org/photo.jpg',
                    width: 1600,
                    height: 1000,
                  },
                ],
              },
            ],
          },
        });
      }
      throw Error('Unexpected request ' + target);
    });
    vi.stubGlobal('fetch', fetch);
    const summary = await getArticleSummary('Third-level photo');
    expect(summary.thumbnailUrl).toBe('https://upload.wikimedia.org/photo.jpg');
    expect(summary.imageFileName).toBe('Article_photo.jpg');
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('bounds image-info candidates and rejects non-image, tiny and redirected chrome files', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        const target = String(url);
        if (target.includes('/page/summary/')) return jsonResponse(summaryBody());
        const params = new URL(target).searchParams;
        if (params.get('prop') === 'pageimages') return jsonResponse(pageImagesBody(null));
        if (params.get('prop') === 'images|revisions')
          return jsonResponse(
            articleFilesBody(Array.from({ length: 30 }, (_, i) => `File:Candidate_${i}.png`)),
          );
        expect(params.get('titles')?.split('|')).toHaveLength(12);
        return jsonResponse({
          query: {
            redirects: [{ from: 'File:Candidate_2.png', to: 'File:Blue_pencil.svg' }],
            pages: [
              {
                title: 'File:Candidate_0.png',
                imageinfo: [
                  { mime: 'application/pdf', thumburl: 'https://upload.wikimedia.org/paper.png' },
                ],
              },
              {
                title: 'File:Candidate_1.png',
                imageinfo: [
                  {
                    mime: 'image/png',
                    thumburl: 'https://upload.wikimedia.org/tiny.png',
                    width: 16,
                    height: 16,
                  },
                ],
              },
              {
                title: 'File:Blue_pencil.svg',
                imageinfo: [
                  {
                    mime: 'image/svg+xml',
                    thumburl: 'https://upload.wikimedia.org/Blue_pencil.svg',
                  },
                ],
              },
            ],
          },
        });
      }),
    );
    const summary = await getArticleSummary('No suitable third-level art');
    expect(summary.imageUrl).toBeNull();
    expect(summary.imageFileName).toBeNull();
  });

  it('falls back to a flag when no better image is usable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        const target = String(url);
        if (target.includes('/page/summary/')) return jsonResponse(summaryBody());
        const params = new URL(target).searchParams;
        if (params.get('prop') === 'pageimages') return jsonResponse(pageImagesBody(null));
        if (params.get('prop') === 'images|revisions')
          return jsonResponse(articleFilesBody(['File:Flag_of_Place.svg']));
        return jsonResponse({
          query: {
            pages: [
              {
                title: 'File:Flag_of_Place.svg',
                imageinfo: [
                  {
                    mime: 'image/svg+xml',
                    thumburl: 'https://upload.wikimedia.org/flag-place.svg.png',
                  },
                ],
              },
            ],
          },
        });
      }),
    );
    expect((await getArticleSummary('Flag-only article')).imageFileName).toBe('Flag_of_Place.svg');
  });

  it('does not fail card summaries when the third-level lookup fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        const target = String(url);
        if (target.includes('/page/summary/')) return jsonResponse(summaryBody());
        if (new URL(target).searchParams.get('prop') === 'pageimages')
          return jsonResponse(pageImagesBody(null));
        return jsonResponse({ error: 'Upstream unavailable' }, 400);
      }),
    );
    await expect(getArticleSummary('Unavailable article files')).resolves.toMatchObject({
      imageUrl: null,
      imageFileName: null,
    });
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
  it('carries the third-level filename into screening instead of the metrics filename', async () => {
    const fetch = vi.fn(async (url: string | URL) => {
      const target = String(url);
      if (target.includes('commons.wikimedia.org')) {
        expect(new URL(target).searchParams.get('titles')).toBe('File:Recovered portrait.jpg');
        return jsonResponse({
          query: {
            pages: [
              {
                title: 'File:Recovered portrait.jpg',
                categories: [{ ns: 14, title: 'Category:Nude photographs' }],
              },
            ],
          },
        });
      }
      if (target.includes('/page/summary/'))
        return jsonResponse(summaryBody({ title: 'Recovered-art integration' }));
      if (target.includes('articlequality:predict'))
        return jsonResponse({
          enwiki: {
            scores: {
              993368: { articlequality: { score: { probability: { GA: 0.2, FA: 0.3 } } } },
            },
          },
        });
      if (target.includes('/pageviews/'))
        return jsonResponse({
          items: [{ article: 'Recovered-art_integration', views: 100, timestamp: '2026101100' }],
        });
      const prop = new URL(target).searchParams.get('prop');
      if (prop === 'pageimages') return jsonResponse(pageImagesBody(null));
      if (prop === 'images|revisions')
        return jsonResponse(articleFilesBody(['File:Recovered portrait.jpg']));
      if (prop === 'imageinfo')
        return jsonResponse({
          query: {
            pages: [
              {
                title: 'File:Recovered portrait.jpg',
                imageinfo: [
                  {
                    mime: 'image/jpeg',
                    thumburl:
                      'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Recovered_portrait.jpg/1000px-Recovered_portrait.jpg',
                  },
                ],
              },
            ],
          },
        });
      return jsonResponse({
        query: {
          pages: [
            {
              pageid: 9843,
              title: 'Recovered-art integration',
              ns: 0,
              length: 10000,
              pageimage: 'Unrelated metrics filename.jpg',
              revisions: [{ revid: 993368, size: 10000, slots: { main: { content: 'Example' } } }],
            },
          ],
        },
      });
    });
    vi.stubGlobal('fetch', fetch);
    const profile = await getCardProfile('Recovered-art integration');
    expect(profile.pageImageFileName).toBe('Recovered portrait.jpg');
    expect(await getImageFileCategories(profile)).toEqual(['Nude photographs']);
  });

  it('does not mark unknown traffic as Common under an active source-index policy', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        const target = new URL(String(url));
        if (target.pathname.includes('/w/api.php'))
          return jsonResponse({
            query: {
              pages: [
                {
                  pageid: 987,
                  title: target.searchParams.get('titles'),
                  ns: 0,
                  length: 10000,
                  revisions: [{ revid: 989, size: 10000, slots: { main: { content: 'Example' } } }],
                },
              ],
            },
          });
        return jsonResponse({ error: 'Unavailable metrics' }, 400);
      }),
    );
    await expect(
      getCardProfile('Unverified source-index traffic', {
        withSummary: false,
        sourceIndexSnapshotId: 'snapshot',
      }),
    ).rejects.toThrow('verified pageview');
    await expect(
      getCardProfile('Legacy unknown traffic', { withSummary: false }),
    ).resolves.toMatchObject({
      rarity: 'COMMON',
      degraded: expect.arrayContaining(['pageviews']),
    });
  });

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
    expect(profile.pageImageFileName).toBe('example.jpg');
  });
});

describe('locator-map artwork', () => {
  function stubArticle(
    title: string,
    page: Record<string, unknown>,
    summary = summaryBody({ title }),
  ) {
    const requests: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        const target = String(url);
        requests.push(target);
        if (target.includes('/page/summary/')) return jsonResponse(summary);
        if (target.includes('www.wikidata.org') && target.includes('action=wbgetclaims'))
          return jsonResponse({
            claims: {
              P18: [{ rank: 'normal', mainsnak: { datavalue: { value: 'Wikidata village.jpg' } } }],
            },
          });
        if (target.includes('www.wikidata.org'))
          return jsonResponse({
            query: {
              pages: [
                {
                  title: 'Q7',
                  thumbnail: { source: 'https://upload.wikimedia.org/wikidata-village.jpg' },
                  pageimage: 'Wikidata village.jpg',
                },
              ],
            },
          });
        if (target.includes('articlequality:predict')) return jsonResponse({}, 400);
        if (target.includes('/pageviews/'))
          return jsonResponse({ items: [{ article: title, views: 10, timestamp: '2026101100' }] });
        const prop = new URL(target).searchParams.get('prop') ?? '';
        if (prop === 'pageimages') return jsonResponse(pageImagesBody(null));
        if (prop === 'images|revisions') return jsonResponse(articleFilesBody([]));
        return jsonResponse({
          query: {
            pages: [
              {
                pageid: 77,
                title,
                ns: 0,
                length: 5000,
                revisions: [{ revid: 78, size: 5000, slots: { main: { content: 'Village.' } } }],
                ...page,
              },
            ],
          },
        });
      }),
    );
    return requests;
  }

  it('gives a place with no picture a map of its coordinates, from the same batch request', async () => {
    const requests = stubArticle('Pullaiahgaripalli', {
      coordinates: [{ lat: 13.616611, lon: 79.275689, primary: true, globe: 'earth' }],
    });
    const profile = await getCardProfile('Pullaiahgaripalli');
    expect(profile.thumbnailUrl).toBe('/card-map/13.617,79.276.svg');
    expect(profile.imageUrl).toBe('/card-map/13.617,79.276.svg');
    // The map is not a Wikimedia file: nothing to screen by file categories.
    expect(profile.pageImageFileName).toBeNull();
    const batch = requests.find((url) => url.includes('/w/api.php') && url.includes('revisions'));
    expect(new URL(batch!).searchParams.get('prop')).toContain('coordinates');
    expect(new URL(batch!).searchParams.get('coprimary')).toBe('primary');
  });

  it('keeps the photo when the article has one', async () => {
    stubArticle(
      'Photographed village',
      { coordinates: [{ lat: 10, lon: 10, globe: 'earth' }] },
      summaryBody({
        title: 'Photographed village',
        thumbnail: { source: 'https://upload.wikimedia.org/village.jpg' },
      }),
    );
    const profile = await getCardProfile('Photographed village');
    expect(profile.thumbnailUrl).toBe('https://upload.wikimedia.org/village.jpg');
  });

  it('prefers a Wikidata picture to the map', async () => {
    const requests = stubArticle(
      'Pictured village',
      { coordinates: [{ lat: 10, lon: 10, globe: 'earth' }], pageprops: { wikibase_item: 'Q7' } },
      summaryBody({ title: 'Pictured village', wikibase_item: 'Q7' }),
    );
    const profile = await getCardProfile('Pictured village');
    expect(requests.some((url) => url.includes('www.wikidata.org'))).toBe(true);
    expect(profile.thumbnailUrl).toBe('https://upload.wikimedia.org/wikidata-village.jpg');
  });

  it('ignores coordinates on another world', async () => {
    stubArticle('Mare Imbrium', { coordinates: [{ lat: 32.8, lon: -15.6, globe: 'moon' }] });
    const profile = await getCardProfile('Mare Imbrium');
    expect(profile.thumbnailUrl).toBeNull();
  });
});

describe('Wikidata artwork', () => {
  const p18 = (...files: string[]) =>
    jsonResponse({
      claims: {
        P18: files.map((value) => ({ rank: 'normal', mainsnak: { datavalue: { value } } })),
      },
    });
  const douglas = {
    title: 'Q42',
    thumbnail: {
      source:
        'https://thumb.wikimedia.org/wikipedia/commons/thumb/6/64/Douglas_adams_portrait.jpg/330px-Douglas_adams_portrait.jpg',
    },
    pageimage: 'Douglas_adams_portrait.jpg',
  };

  it('reads item images for many items in one request', async () => {
    const fetch = vi.fn(async (url: string | URL) =>
      new URL(String(url)).searchParams.get('action') === 'wbgetclaims'
        ? p18('Douglas adams portrait.jpg')
        : jsonResponse({
            query: {
              pages: [douglas, { title: 'Q1', pageimage: 'Ambox warning.svg' }, { title: 'Q2' }],
            },
          }),
    );
    vi.stubGlobal('fetch', fetch);
    const found = await getWikidataArtwork(['Q42', 'Q1', 'Q2', 'not-an-id']);
    // One page-image request for all items, then one P18 check for the one with a picture.
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(new URL(String(fetch.mock.calls[1]![0])).searchParams.get('entity')).toBe('Q42');
    const url = new URL(String(fetch.mock.calls[0]![0]));
    expect(url.hostname).toBe('www.wikidata.org');
    expect(url.searchParams.get('titles')).toBe('Q42|Q1|Q2');
    expect(found.get('Q42')).toEqual({
      url: douglas.thumbnail.source,
      fileName: 'Douglas adams portrait.jpg',
    });
    expect(found.get('Q1')).toBeNull();
    expect(found.get('Q2')).toBeNull();
  });

  it('refuses a page image that is not the item photo, such as a logo or locator map', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) =>
        new URL(String(url)).searchParams.get('action') === 'wbgetclaims'
          ? p18()
          : jsonResponse({
              query: {
                pages: [
                  {
                    title: 'Q5',
                    thumbnail: { source: 'https://upload.wikimedia.org/Show_logo.svg.png' },
                    pageimage: 'Show_logo.svg',
                  },
                ],
              },
            }),
      ),
    );
    expect((await getWikidataArtwork(['Q5'])).get('Q5')).toBeNull();
  });

  it('leaves an item out when its P18 check fails, so a later import can retry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) =>
        new URL(String(url)).searchParams.get('action') === 'wbgetclaims'
          ? jsonResponse({ error: 'down' }, 400)
          : jsonResponse({ query: { pages: [{ ...douglas, title: 'Q43' }] } }),
      ),
    );
    expect((await getWikidataArtwork(['Q43'])).has('Q43')).toBe(false);
  });

  it('leaves items out when the request fails, so a later import can retry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'down' }, 400)),
    );
    expect((await getWikidataArtwork(['Q42'])).size).toBe(0);
  });

  it('gives an article with no picture its Wikidata picture, screened like any file', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const target = new URL(String(input));
        if (target.hostname === 'www.wikidata.org')
          return target.searchParams.get('action') === 'wbgetclaims'
            ? p18('Douglas_adams_portrait.jpg')
            : jsonResponse({ query: { pages: [douglas] } });
        if (target.pathname.includes('/page/summary/'))
          return jsonResponse(summaryBody({ title: 'Douglas Adams', wikibase_item: 'Q42' }));
        const prop = target.searchParams.get('prop');
        if (prop === 'pageimages') return jsonResponse(pageImagesBody(null));
        if (prop === 'images|revisions') return jsonResponse(articleFilesBody([]));
        throw new Error(`Unexpected request ${target}`);
      }),
    );
    const summary = await getArticleSummary('Douglas Adams');
    expect(summary.thumbnailUrl).toBe(douglas.thumbnail.source);
    expect(summary.imageFileName).toBe('Douglas adams portrait.jpg');
  });
});

describe('getFileArtworkBatch', () => {
  it('finds artwork for several articles with one file list and one image-info request', async () => {
    const fetch = vi.fn(async (url: string | URL) => {
      const params = new URL(String(url)).searchParams;
      if (params.get('prop') === 'images' && !params.has('imcontinue'))
        return jsonResponse({
          continue: { imcontinue: '2|B_photo.jpg', continue: '||' },
          query: {
            pages: [
              { title: 'Batch article A', images: [{ title: 'File:A_photo.jpg' }] },
              { title: 'Batch article B', images: [{ title: 'File:A_unused.jpg' }] },
              { title: 'Batch article C' },
            ],
          },
        });
      if (params.get('prop') === 'images')
        return jsonResponse({
          query: { pages: [{ title: 'Batch article B', images: [{ title: 'File:B_photo.jpg' }] }] },
        });
      expect(params.get('prop')).toBe('imageinfo');
      expect(params.get('titles')).toBe('File:A_photo.jpg|File:B_photo.jpg');
      return jsonResponse({
        query: {
          pages: ['File:A_photo.jpg', 'File:B_photo.jpg'].map((title) => ({
            title,
            imageinfo: [
              {
                mime: 'image/jpeg',
                thumburl: `https://upload.wikimedia.org/${title.slice(5)}`,
                width: 1000,
                height: 700,
              },
            ],
          })),
        },
      });
    });
    vi.stubGlobal('fetch', fetch);

    const found = await getFileArtworkBatch([
      { title: 'Batch article A', wikitext: '[[File:A_photo.jpg|thumb]]' },
      { title: 'Batch article B', wikitext: '[[File:B_photo.jpg|thumb]]' },
      { title: 'Batch article C', wikitext: 'No pictures here.' },
    ]);

    expect(fetch).toHaveBeenCalledTimes(3);
    expect(found.get('Batch article A')).toEqual({
      url: 'https://upload.wikimedia.org/A_photo.jpg',
      fileName: 'A_photo.jpg',
    });
    expect(found.get('Batch article B')?.fileName).toBe('B_photo.jpg');
    expect(found.get('Batch article C')).toBeNull();
  });

  it('takes the first picture the article shows, past 50 alphabetically earlier files', async () => {
    const early = Array.from({ length: 60 }, (_, index) => `File:A${index} later scene.jpg`);
    const fetch = vi.fn(async (url: string | URL) => {
      const params = new URL(String(url)).searchParams;
      if (params.get('prop') === 'images')
        return jsonResponse({
          query: {
            pages: [
              {
                title: 'Reading order article',
                images: [...early, 'File:Zebra lead.jpg'].map((title) => ({ title })),
              },
            ],
          },
        });
      return jsonResponse({
        query: {
          pages: params
            .get('titles')!
            .split('|')
            .map((title) => ({
              title,
              imageinfo: [
                { mime: 'image/jpeg', thumburl: 'https://upload.wikimedia.org/x.jpg', width: 900 },
              ],
            })),
        },
      });
    });
    vi.stubGlobal('fetch', fetch);

    const found = await getFileArtworkBatch([
      {
        title: 'Reading order article',
        wikitext: `{{Infobox|image=Zebra lead.jpg}} ${early.map((file) => `[[${file}]]`).join(' ')}`,
      },
    ]);

    expect(found.get('Reading order article')?.fileName).toBe('Zebra lead.jpg');
  });

  it('leaves every article to the single search when a request fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'Upstream unavailable' }, 400)),
    );
    const found = await getFileArtworkBatch([
      { title: 'Batch failure article', wikitext: '[[File:X.jpg]]' },
    ]);
    expect(found.size).toBe(0);
  });
});

describe('a remembered 404', () => {
  it('is answered like the first one, without a second request', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ title: 'Not found.' }, 404));
    vi.stubGlobal('fetch', fetchMock);
    const window = { days: 7, endDate: new Date('2026-12-20T00:00:00Z') };

    const first = await getPageviewSummary('Nobody Reads This Article', window);
    const second = await getPageviewSummary('Nobody Reads This Article', window);

    expect(first.totalViews).toBe(0);
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('still says that the article does not exist', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ title: 'Not found.' }, 404)),
    );
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await expect(getArticleSummary('No Such Article Remembered')).rejects.toBeInstanceOf(
        WikipediaNotFoundError,
      );
    }
  });
});
