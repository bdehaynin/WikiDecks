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
  getArticleSummary,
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
