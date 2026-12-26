/**
 * lib/wikipedia-hydration.test.ts
 * ---------------------------------------------------------------------------
 * Request-count behaviour of bulk card hydration: index-supplied pageviews skip the
 * per-article pageviews call, the batched PageImages thumbnail replaces the separate
 * artwork-fallback lookup, and scheduled imports may overlap up to three requests while
 * keeping their start times paced. Titles are unique per case so the module's URL cache
 * never leaks between tests.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createWikipediaRequestBudget,
  getCardProfiles,
  getSubjectCategories,
  getFilePageCategoriesBatch,
  getImageFileCategoriesForProfiles,
  getPageviewSummary,
  restLikeExtract,
  withWikipediaRequestBudget,
} from './wikipedia';

afterEach(() => vi.unstubAllGlobals());

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

interface MetricsPage {
  title: string;
  revid: number;
  ns?: number;
  categories?: Array<{ title: string; hidden?: boolean }>;
  pageimage?: string;
  thumbnail?: string;
  /** Summary fields returned when the batched request asks for `extracts|description`. */
  original?: string;
  originalWidth?: number;
  extract?: string;
  description?: string;
  pageprops?: Record<string, string>;
}

function metricsBody(pages: MetricsPage[]) {
  return {
    query: {
      pages: pages.map((page, index) => ({
        pageid: 5000 + index,
        title: page.title,
        ns: page.ns ?? 0,
        length: 10000,
        ...(page.categories
          ? { categories: page.categories.map((category) => ({ ns: 14, ...category })) }
          : {}),
        ...(page.pageimage ? { pageimage: page.pageimage } : {}),
        ...(page.thumbnail ? { thumbnail: { source: page.thumbnail } } : {}),
        ...(page.original
          ? { original: { source: page.original, width: page.originalWidth ?? 800 } }
          : {}),
        ...(page.extract !== undefined ? { extract: page.extract } : {}),
        ...(page.description !== undefined ? { description: page.description } : {}),
        ...(page.pageprops ? { pageprops: page.pageprops } : {}),
        revisions: [{ revid: page.revid, size: 10000, slots: { main: { content: 'Example' } } }],
      })),
    },
  };
}

/** Routes every Wikimedia endpoint a hydration touches and records what was requested. */
function stubWikimedia(pages: MetricsPage[], options: { restImage?: boolean } = {}) {
  const requests: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const target = String(input instanceof Request ? input.url : input);
      const url = new URL(target);
      if (target.includes('articlequality:predict')) {
        requests.push('liftwing');
        return jsonResponse({}, 500);
      }
      if (url.pathname.includes('/page/summary/')) {
        requests.push('summary');
        const title = decodeURIComponent(url.pathname.split('/').pop() ?? '').replace(/_/g, ' ');
        return jsonResponse({
          title,
          displaytitle: title,
          description: 'A description.',
          extract: 'An extract.',
          content_urls: { desktop: { page: `https://en.wikipedia.org/wiki/${title}` } },
          ...(options.restImage
            ? { thumbnail: { source: 'https://upload.wikimedia.org/rest-lead.jpg' } }
            : {}),
        });
      }
      if (url.pathname.includes('/metrics/pageviews/')) {
        requests.push('pageviews');
        return jsonResponse({
          items: [{ article: 'X', views: 777, timestamp: '2026090100' }],
        });
      }
      if (url.hostname === 'www.wikidata.org' && url.searchParams.get('action') === 'wbgetclaims') {
        requests.push('wikidata-p18');
        return jsonResponse({
          claims: {
            P18: [{ rank: 'normal', mainsnak: { datavalue: { value: 'Wikidata portrait.jpg' } } }],
          },
        });
      }
      if (url.hostname === 'www.wikidata.org') {
        requests.push('wikidata');
        const wanted = (url.searchParams.get('titles') ?? '').split('|');
        return jsonResponse({
          query: {
            pages: wanted.map((title) =>
              title === 'Q101'
                ? {
                    title,
                    thumbnail: { source: 'https://upload.wikimedia.org/wikidata-portrait.jpg' },
                    pageimage: 'Wikidata_portrait.jpg',
                  }
                : { title },
            ),
          },
        });
      }
      if (url.pathname.includes('/w/api.php')) {
        const prop = url.searchParams.get('prop') ?? '';
        if (prop === 'images|revisions') {
          requests.push('file-artwork');
          return jsonResponse({ query: { pages: [{ pageid: 1, title: 'x', images: [] }] } });
        }
        if (prop === 'images') {
          requests.push('file-list');
          const wanted = (url.searchParams.get('titles') ?? '').split('|');
          return jsonResponse({ query: { pages: wanted.map((title) => ({ title, images: [] })) } });
        }
        if (prop.includes('revisions')) {
          requests.push('metrics');
          const wanted = (url.searchParams.get('titles') ?? '').split('|');
          return jsonResponse(metricsBody(pages.filter((page) => wanted.includes(page.title))));
        }
        if (prop === 'pageimages') {
          requests.push('pageimages-fallback');
          return jsonResponse({ query: { pages: [{ pageid: 1, title: 'x' }] } });
        }
      }
      requests.push(`other:${target}`);
      return jsonResponse({}, 404);
    }),
  );
  return requests;
}

const window = { pageviewDays: 30, endDate: new Date('2026-09-30T00:00:00Z') };

describe('index-supplied pageviews', () => {
  it('skips the pageviews request, uses the index count and reports the same window', async () => {
    const requests = stubWikimedia([{ title: 'Hydration Known', revid: 1001 }]);
    const [profile] = await getCardProfiles(['Hydration Known'], {
      ...window,
      knownPageviews: new Map([['Hydration Known', 4321]]),
    });
    expect(requests).not.toContain('pageviews');
    expect(profile?.pageviews).toBe(4321);
    expect(profile?.pageviewWindow).toEqual({
      days: 30,
      startDate: '2026-09-01',
      endDate: '2026-09-30',
    });
    expect(profile?.degraded).not.toContain('pageviews');
  });

  it('still requests pageviews for titles the index did not supply', async () => {
    const requests = stubWikimedia([{ title: 'Hydration Unknown', revid: 1002 }]);
    const [profile] = await getCardProfiles(['Hydration Unknown'], {
      ...window,
      knownPageviews: new Map([['Some Other Title', 5]]),
    });
    expect(requests.filter((request) => request === 'pageviews')).toHaveLength(1);
    expect(profile?.pageviews).toBe(777);
  });

  it('re-checks a sampled title against the API but keeps the index value', async () => {
    const requests = stubWikimedia([{ title: 'Hydration Sampled', revid: 1003 }]);
    const onResult = vi.fn();
    const [profile] = await getCardProfiles(['Hydration Sampled'], {
      ...window,
      knownPageviews: new Map([['Hydration Sampled', 900]]),
      pageviewVerification: { sampleRate: 1, onResult },
    });
    expect(requests.filter((request) => request === 'pageviews')).toHaveLength(1);
    expect(onResult).toHaveBeenCalledWith({
      title: 'Hydration Sampled',
      indexViews: 900,
      apiViews: 777,
    });
    expect(profile?.pageviews).toBe(900);
  });

  it('never samples at rate 0 and never fails the card when verification errors', async () => {
    const requests = stubWikimedia([
      { title: 'Hydration Unsampled', revid: 1004 },
      { title: 'Hydration Broken Check', revid: 1005 },
    ]);
    const onResult = vi.fn();
    await getCardProfiles(['Hydration Unsampled'], {
      ...window,
      knownPageviews: new Map([['Hydration Unsampled', 1]]),
      pageviewVerification: { sampleRate: 0, onResult },
    });
    expect(requests).not.toContain('pageviews');
    expect(onResult).not.toHaveBeenCalled();

    const [broken] = await getCardProfiles(['Hydration Broken Check'], {
      ...window,
      knownPageviews: new Map([['Hydration Broken Check', 2]]),
      pageviewVerification: {
        sampleRate: 1,
        onResult: () => {
          throw new Error('reporting failed');
        },
      },
    });
    expect(broken?.pageviews).toBe(2);
  });
});

describe('articles newer than the pageview window', () => {
  /** Pageviews exist only for windows ending after `createdOn` (YYYYMMDD). */
  function stubNewArticle(title: string, createdOn: string) {
    const pageviewEnds: string[] = [];
    stubWikimedia([{ title, revid: 1100 }]);
    const routed = vi.mocked(fetch).getMockImplementation()!;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(String(input instanceof Request ? input.url : input));
        if (url.pathname.includes('/metrics/pageviews/')) {
          const end = url.pathname.split('/').pop()!.slice(0, 8);
          pageviewEnds.push(end);
          return end > createdOn
            ? jsonResponse({ items: [{ article: 'X', views: 4800, timestamp: `${createdOn}00` }] })
            : jsonResponse({ type: 'not_found' }, 404);
        }
        return routed(input);
      }),
    );
    return pageviewEnds;
  }

  it('measures an article missing from the fixed window over the latest complete days', async () => {
    const ends = stubNewArticle('Hydration Created In November', '20261115');
    const [profile] = await getCardProfiles(['Hydration Created In November'], window);
    expect(ends[0]).toBe('20260930');
    expect(ends).toHaveLength(2);
    expect(profile?.pageviews).toBe(4800);
    expect(profile?.rarity).not.toBe('COMMON');
    expect((profile?.pageviewWindow.endDate ?? '') > '2026-09-30').toBe(true);
    expect(profile?.degraded).not.toContain('pageviews');
  });

  it('keeps the window count, with no second request, when the article had views in it', async () => {
    const ends = stubNewArticle('Hydration Existed In September', '20260801');
    const [profile] = await getCardProfiles(['Hydration Existed In September'], window);
    expect(ends).toEqual(['20260930']);
    expect(profile?.pageviews).toBe(4800);
    expect(profile?.pageviewWindow.endDate).toBe('2026-09-30');
  });

  it('does not re-measure without a fixed window', async () => {
    const ends = stubNewArticle('Hydration No Window', '29991231');
    const [profile] = await getCardProfiles(['Hydration No Window']);
    expect(ends).toHaveLength(1);
    expect(profile?.pageviews).toBe(0);
  });
});

describe('batched PageImages thumbnail', () => {
  it('serves the artwork fallback from the metrics batch without a pageimages request', async () => {
    const requests = stubWikimedia([
      {
        title: 'Hydration Batched Art',
        revid: 1010,
        pageimage: 'Batched_art.jpg',
        thumbnail:
          'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Batched_art.jpg/1000px-Batched_art.jpg',
      },
    ]);
    const [profile] = await getCardProfiles(['Hydration Batched Art'], {
      ...window,
      knownPageviews: new Map([['Hydration Batched Art', 10]]),
    });
    expect(requests).not.toContain('pageimages-fallback');
    expect(profile?.imageUrl).toBe(
      'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Batched_art.jpg/1000px-Batched_art.jpg',
    );
    expect(profile?.thumbnailUrl).toBe(profile?.imageUrl);
  });

  it('prefers the REST lead image and does not touch the batched thumbnail', async () => {
    const requests = stubWikimedia(
      [
        {
          title: 'Hydration Lead Wins',
          revid: 1011,
          pageimage: 'Other.jpg',
          thumbnail:
            'https://upload.wikimedia.org/wikipedia/commons/thumb/c/cd/Other.jpg/1000px-Other.jpg',
        },
      ],
      { restImage: true },
    );
    const [profile] = await getCardProfiles(['Hydration Lead Wins'], {
      ...window,
      knownPageviews: new Map([['Hydration Lead Wins', 10]]),
    });
    expect(profile?.thumbnailUrl).toBe('https://upload.wikimedia.org/rest-lead.jpg');
    expect(requests).not.toContain('pageimages-fallback');
  });

  it('goes straight to the file search when the article has no page image at all', async () => {
    const requests = stubWikimedia([{ title: 'Hydration No Art', revid: 1012 }]);
    const [profile] = await getCardProfiles(['Hydration No Art'], {
      ...window,
      knownPageviews: new Map([['Hydration No Art', 10]]),
    });
    expect(requests).not.toContain('pageimages-fallback');
    expect(requests).toContain('file-artwork');
    expect(profile?.imageUrl).toBeNull();
  });
});

describe('bounded request concurrency', () => {
  async function peakInFlight(concurrency: number | undefined, intervalMs: number) {
    let inFlight = 0;
    let peak = 0;
    const startedAt: number[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        startedAt.push(Date.now());
        await new Promise((resolve) => setTimeout(resolve, 60));
        inFlight -= 1;
        return jsonResponse({ items: [{ article: 'X', views: 1, timestamp: '2026090100' }] });
      }),
    );
    const budget = createWikipediaRequestBudget({
      deadline: Date.now() + 60_000,
      maxRequests: 100,
      minIntervalMs: intervalMs,
      concurrency,
    });
    const tag = `${concurrency ?? 'default'}-${intervalMs}-${Math.random().toString(36).slice(2)}`;
    await withWikipediaRequestBudget(budget, () =>
      Promise.all(
        Array.from({ length: 8 }, (_, n) => getPageviewSummary(`Concurrency ${tag} ${n}`, window)),
      ),
    );
    return { peak, startedAt, budget };
  }

  it('stays strictly serial by default', async () => {
    const { peak, budget } = await peakInFlight(undefined, 5);
    expect(peak).toBe(1);
    expect(budget.concurrency).toBe(1);
    expect(budget.requests).toBe(8);
  });

  it('overlaps up to three requests and never more, even if more are requested', async () => {
    const { peak, budget } = await peakInFlight(10, 5);
    expect(budget.concurrency).toBe(3);
    expect(peak).toBe(3);
  });

  it('keeps request starts at least one interval apart', async () => {
    // Fake timers make the schedule exact; real timers fire late under load and blur the gaps.
    vi.useFakeTimers();
    try {
      const startedAt: number[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          startedAt.push(Date.now());
          await new Promise((resolve) => setTimeout(resolve, 60));
          return jsonResponse({ items: [{ article: 'X', views: 1, timestamp: '2026090100' }] });
        }),
      );
      const budget = createWikipediaRequestBudget({
        deadline: Date.now() + 60_000,
        maxRequests: 100,
        minIntervalMs: 40,
        concurrency: 3,
      });
      const tag = Math.random().toString(36).slice(2);
      const all = withWikipediaRequestBudget(budget, () =>
        Promise.all(
          Array.from({ length: 8 }, (_, n) => getPageviewSummary(`Paced ${tag} ${n}`, window)),
        ),
      );
      await vi.advanceTimersByTimeAsync(5_000);
      await all;
      const sorted = [...startedAt].sort((a, b) => a - b);
      const gaps = sorted.slice(1).map((time, index) => time - sorted[index]!);
      expect(sorted).toHaveLength(8);
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(40);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops issuing requests once the request budget is spent', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ items: [] })),
    );
    const budget = createWikipediaRequestBudget({
      deadline: Date.now() + 60_000,
      maxRequests: 2,
      minIntervalMs: 1,
      concurrency: 3,
    });
    const tag = Math.random().toString(36).slice(2);
    const settled = await withWikipediaRequestBudget(budget, () =>
      Promise.allSettled(
        Array.from({ length: 5 }, (_, n) => getPageviewSummary(`Budget ${tag} ${n}`, window)),
      ),
    );
    expect(settled.filter((result) => result.status === 'rejected').length).toBeGreaterThanOrEqual(
      3,
    );
    expect(budget.requests).toBeLessThanOrEqual(budget.maxRequests + budget.concurrency);
  });
});

describe('restLikeExtract', () => {
  it('gives up on an introduction with a formula, which stops mid-sentence', () => {
    expect(
      restLikeExtract(`${'A long first line about numbers. '.repeat(6)}where\n{\\displaystyle x}`),
    ).toBeNull();
  });
  const lead = (text: string) =>
    `${text}. ${'It has been widely covered by many sources. '.repeat(3)}`.trim();

  it('keeps only the first paragraph', () => {
    const first = lead('Ada is a fictional person who appears in many examples');
    expect(
      restLikeExtract(`${first}\nA second paragraph that must not appear in the extract.`),
    ).toBe(first);
  });

  it('drops parenthetical asides with spaces and closes the gap before punctuation', () => {
    expect(
      restLikeExtract(
        lead('Maureen Denise McCormick (born August 5, 1956) is an American actress'),
      ),
    ).toMatch(/^Maureen Denise McCormick is an American actress\./);
    expect(
      restLikeExtract(
        lead(
          'The Unification Church (Korean: 통일교), officially the Family Federation, is a movement',
        ),
      ),
    ).toMatch(/^The Unification Church, officially the Family Federation, is a movement\./);
  });

  it('keeps abbreviations, year ranges and unit conversions', () => {
    const text = restLikeExtract(
      lead('The league (NFL) aired a show (1969–1974) beside a river 97 miles (156 km) west'),
    );
    expect(text).toContain('(NFL)');
    expect(text).toContain('(1969–1974)');
    expect(text).toContain('(156 km)');
  });

  it('drops pronunciation asides even without spaces', () => {
    expect(
      restLikeExtract(lead('Francisco Alarcón, known as Isco ([ˈisko]), is a footballer')),
    ).toMatch(/^Francisco Alarcón, known as Isco, is a footballer\./);
  });

  it('handles nested and unbalanced parentheses without losing text', () => {
    expect(
      restLikeExtract(lead('Alpha (beta (gamma delta) epsilon) is a letter sequence')),
    ).toMatch(/^Alpha is a letter sequence\./);
    expect(restLikeExtract(lead('Broken (never closed is still here'))).toContain(
      '(never closed is still here',
    );
  });

  it('returns null for empty or short first paragraphs so REST decides', () => {
    expect(restLikeExtract('')).toBeNull();
    expect(restLikeExtract('Too short to trust.')).toBeNull();
    expect(restLikeExtract(`\n\n${'x'.repeat(40)}\n${'y'.repeat(300)}`)).toBeNull();
  });
});

describe('batched summaries', () => {
  const art =
    'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Portrait.jpg/330px-Portrait.jpg';
  const full = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Portrait.jpg';
  const intro = `Batch Person (born 1970) is a person who appears in tests. ${'More detail follows here. '.repeat(6)}`;

  /** Records every URL fetched while still routing it through the Wikimedia stub. */
  function recordUrls(pages: MetricsPage[]) {
    const urls: string[] = [];
    const requests = stubWikimedia(pages);
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
      urls.push(String(input instanceof Request ? input.url : input));
      return inner(input, init);
    });
    return { urls, requests };
  }

  it('builds the summary from the metrics batch with no REST summary request', async () => {
    const requests = stubWikimedia([
      {
        title: 'Batch Person',
        revid: 2001,
        pageimage: 'Portrait.jpg',
        thumbnail: art,
        original: full,
        extract: intro,
        description: 'A <i>test</i> person',
        pageprops: { wikibase_item: 'Q42' },
      },
    ]);
    const [profile] = await getCardProfiles(['Batch Person'], {
      ...window,
      batchSummary: true,
      knownPageviews: new Map([['Batch Person', 10]]),
    });
    expect(requests).not.toContain('summary');
    expect(profile).toMatchObject({
      wikiTitle: 'Batch Person',
      description: 'A test person',
      thumbnailUrl: art,
      imageUrl: full,
      pageImageFileName: 'Portrait.jpg',
      wikibaseItem: 'Q42',
      pageUrl: 'https://en.wikipedia.org/wiki/Batch_Person',
    });
    expect(profile?.extract.startsWith('Batch Person is a person who appears in tests.')).toBe(
      true,
    );
  });

  it('searches the files of every imageless article in the batch with one request', async () => {
    const requests = stubWikimedia([
      { title: 'Imageless One', revid: 2101, extract: intro },
      { title: 'Imageless Two', revid: 2102, extract: intro },
    ]);
    const profiles = await getCardProfiles(['Imageless One', 'Imageless Two'], {
      ...window,
      batchSummary: true,
      knownPageviews: new Map([
        ['Imageless One', 10],
        ['Imageless Two', 10],
      ]),
    });
    expect(profiles.map((profile) => profile?.wikiTitle)).toEqual([
      'Imageless One',
      'Imageless Two',
    ]);
    expect(requests.filter((request) => request === 'file-list')).toHaveLength(1);
    expect(requests).not.toContain('file-artwork');
  });

  it('asks Wikidata once for every article still without a picture', async () => {
    const requests = stubWikimedia([
      {
        title: 'Pictured Person',
        revid: 2201,
        extract: intro,
        pageprops: { wikibase_item: 'Q101' },
      },
      {
        title: 'Unpictured Person',
        revid: 2202,
        extract: intro,
        pageprops: { wikibase_item: 'Q102' },
      },
    ]);
    const [pictured, unpictured] = await getCardProfiles(['Pictured Person', 'Unpictured Person'], {
      ...window,
      batchSummary: true,
      knownPageviews: new Map([
        ['Pictured Person', 10],
        ['Unpictured Person', 10],
      ]),
    });
    expect(requests.filter((request) => request === 'wikidata')).toHaveLength(1);
    expect(pictured).toMatchObject({
      thumbnailUrl: 'https://upload.wikimedia.org/wikidata-portrait.jpg',
      pageImageFileName: 'Wikidata portrait.jpg',
    });
    expect(unpictured?.thumbnailUrl).toBeNull();
  });

  it('does not ask for summary fields unless enabled', async () => {
    const { urls } = recordUrls([{ title: 'Batch Flag Off', revid: 2002 }]);
    await getCardProfiles(['Batch Flag Off'], { ...window, withSummary: false });
    const metricsUrl = new URL(urls.find((url) => url.includes('/w/api.php'))!);
    expect(metricsUrl.searchParams.get('prop')).not.toContain('extracts');
    expect(metricsUrl.searchParams.get('pithumbsize')).toBe('1000');
  });

  it('requests extracts, original images and card-sized thumbnails when enabled', async () => {
    const { urls } = recordUrls([{ title: 'Batch Flag On', revid: 2003 }]);
    await getCardProfiles(['Batch Flag On'], { ...window, batchSummary: true });
    const metricsUrl = new URL(urls.find((url) => url.includes('/w/api.php'))!);
    expect(metricsUrl.searchParams.get('prop')).toContain('extracts|description');
    expect(metricsUrl.searchParams.get('exintro')).toBe('1');
    expect(metricsUrl.searchParams.get('explaintext')).toBe('1');
    expect(metricsUrl.searchParams.get('exlimit')).toBe('20');
    expect(metricsUrl.searchParams.get('piprop')).toBe('name|thumbnail|original');
    expect(metricsUrl.searchParams.get('pithumbsize')).toBe('330');
  });

  it('keeps the REST summary full-size URL form and page URL encoding', async () => {
    stubWikimedia([
      {
        title: 'Batch, Comma Title',
        revid: 2010,
        pageimage: 'Portrait.jpg',
        thumbnail: art,
        original: `${full}?utm_source=en.wikipedia.org&utm_campaign=api&utm_content=original`,
        extract: intro,
      },
    ]);
    const [profile] = await getCardProfiles(['Batch, Comma Title'], {
      ...window,
      batchSummary: true,
      knownPageviews: new Map([['Batch, Comma Title', 10]]),
    });
    expect(profile?.imageUrl).toBe(
      `${full}?utm_source=en.wikipedia.org&utm_campaign=api&utm_content=thumbnail_unscaled`,
    );
    expect(profile?.pageUrl).toBe('https://en.wikipedia.org/wiki/Batch%2C_Comma_Title');
  });

  it('uses the thumbnail as the full-size image when the page has no separate original', async () => {
    const requests = stubWikimedia([
      {
        title: 'Batch Thumb Only',
        revid: 2012,
        pageimage: 'Portrait.jpg',
        thumbnail: art,
        extract: intro,
      },
    ]);
    const [profile] = await getCardProfiles(['Batch Thumb Only'], {
      ...window,
      batchSummary: true,
      knownPageviews: new Map([['Batch Thumb Only', 10]]),
    });
    expect(requests).not.toContain('summary');
    expect(profile?.imageUrl).toBe(art);
  });

  it('uses the REST summary when the first paragraph is too short to trust', async () => {
    const requests = stubWikimedia([
      {
        title: 'Batch Short Lead',
        revid: 2005,
        pageimage: 'Portrait.jpg',
        thumbnail: art,
        original: full,
        extract: 'A very short lead.',
      },
    ]);
    const [profile] = await getCardProfiles(['Batch Short Lead'], {
      ...window,
      batchSummary: true,
      knownPageviews: new Map([['Batch Short Lead', 10]]),
    });
    expect(requests).toContain('summary');
    expect(profile?.extract).toBe('An extract.');
  });

  it('rejects disambiguation pages without a REST summary request', async () => {
    const requests = stubWikimedia([
      { title: 'Batch Disambig', revid: 2006, extract: intro, pageprops: { disambiguation: '' } },
    ]);
    const [profile] = await getCardProfiles(['Batch Disambig'], {
      ...window,
      batchSummary: true,
      knownPageviews: new Map([['Batch Disambig', 10]]),
    });
    expect(profile).toBeNull();
    expect(requests).not.toContain('summary');
  });
});

describe('batched summaries without the REST summary', () => {
  const art =
    'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Portrait.jpg/330px-Portrait.jpg';
  const full = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Portrait.jpg';
  const intro = `Batch Person (born 1970) is a person who appears in tests. ${'More detail follows here. '.repeat(6)}`;

  it('asks for any-licence page images only when building batched summaries', async () => {
    const urls: string[] = [];
    stubWikimedia([
      { title: 'Licence On', revid: 3001 },
      { title: 'Licence Off', revid: 3002 },
    ]);
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
      urls.push(String(input instanceof Request ? input.url : input));
      return inner(input, init);
    });
    await getCardProfiles(['Licence On'], { ...window, batchSummary: true });
    await getCardProfiles(['Licence Off'], { ...window, withSummary: false });
    const metrics = urls
      .filter((url) => url.includes('/w/api.php') && url.includes('revisions'))
      .map((url) => new URL(url).searchParams);
    expect(metrics.find((p) => p.get('titles') === 'Licence On')?.get('pilicense')).toBe('any');
    expect(metrics.find((p) => p.get('titles') === 'Licence Off')?.get('pilicense')).toBeNull();
  });

  it.each([
    ['an SVG original', full.replace('.jpg', '.svg'), 800],
    ['a very wide original', full, 3000],
  ])(
    'uses the card-sized thumbnail as the full-size image for %s, with no REST request',
    async (_name, original, width) => {
      const title = `Thumb For ${width} ${original.endsWith('.svg') ? 'svg' : 'raster'}`;
      const requests = stubWikimedia([
        {
          title,
          revid: 3003,
          pageimage: 'Portrait.jpg',
          thumbnail: art,
          original,
          originalWidth: width,
          extract: intro,
        },
      ]);
      const [profile] = await getCardProfiles([title], {
        ...window,
        batchSummary: true,
        knownPageviews: new Map([[title, 10]]),
      });
      expect(requests).not.toContain('summary');
      expect(profile?.thumbnailUrl).toBe(art);
      expect(profile?.imageUrl).toBe(art);
    },
  );

  it('runs the file-list artwork fallback directly for a page with no lead image', async () => {
    const requests = stubWikimedia([
      { title: 'Imageless Batch', revid: 3004, extract: intro, description: 'No art' },
    ]);
    const [profile] = await getCardProfiles(['Imageless Batch'], {
      ...window,
      batchSummary: true,
      knownPageviews: new Map([['Imageless Batch', 10]]),
    });
    expect(requests).not.toContain('summary');
    expect(requests).not.toContain('pageimages-fallback');
    // The batch's file search replaces the per-article one and reuses the batch's wikitext.
    expect(requests).toContain('file-list');
    expect(requests).not.toContain('file-artwork');
    expect(profile?.description).toBe('No art');
    expect(profile?.imageUrl).toBeNull();
    expect(profile?.extract.startsWith('Batch Person is a person')).toBe(true);
  });

  it('fetches metrics for more than one request batch and keeps the input order', async () => {
    const titles = Array.from(
      { length: 45 },
      (_, n) => `Many Titles ${String(n).padStart(2, '0')}`,
    );
    const requests = stubWikimedia(
      titles.map((title, n) => ({
        title,
        revid: 4000 + n,
        pageimage: 'Portrait.jpg',
        thumbnail: art,
        extract: intro,
      })),
    );
    const profiles = await getCardProfiles(titles, {
      ...window,
      batchSummary: true,
      profileConcurrency: 24,
      knownPageviews: new Map(titles.map((title) => [title, 10])),
    });
    expect(requests.filter((request) => request === 'metrics')).toHaveLength(3);
    expect(profiles.map((profile) => profile?.wikiTitle)).toEqual(titles);
  });
});

describe('batched image file categories', () => {
  type FilePage = { title: string; missing?: boolean; categories?: string[] };

  /** Serves `prop=categories` for file pages per origin; `pages` may be split for continuation. */
  function stubFilePages(options: {
    commons: FilePage[][];
    local?: FilePage[][];
    failCommonsBatch?: boolean;
  }) {
    const calls: Array<{ origin: 'commons' | 'local'; titles: string[]; continued: boolean }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(String(input instanceof Request ? input.url : input));
        const origin = url.hostname.startsWith('commons') ? 'commons' : 'local';
        const titles = (url.searchParams.get('titles') ?? '').split('|');
        const round = Number(url.searchParams.get('clcontinue') ?? 0);
        calls.push({ origin, titles, continued: round > 0 });
        if (origin === 'commons' && options.failCommonsBatch && titles.length > 1)
          return jsonResponse({ error: { code: 'internal_api_error' } });
        const rounds = (origin === 'commons' ? options.commons : (options.local ?? [[]])).map(
          (pages) => pages.filter((page) => titles.includes(page.title)),
        );
        const pages = rounds[round] ?? [];
        return jsonResponse({
          ...(round + 1 < rounds.length ? { continue: { clcontinue: round + 1 } } : {}),
          query: {
            pages: pages.map((page) => ({
              ns: 6,
              title: page.title,
              ...(page.missing ? { missing: true } : {}),
              ...(page.categories
                ? {
                    categories: page.categories.map((name) => ({
                      ns: 14,
                      title: `Category:${name}`,
                    })),
                  }
                : {}),
            })),
          },
        });
      }),
    );
    return calls;
  }

  it('screens a whole batch with one Commons request and one local request', async () => {
    const calls = stubFilePages({
      commons: [
        [
          { title: 'File:Batch A1.jpg', categories: ['Nude photographs', 'Portraits'] },
          { title: 'File:Batch A2.jpg', categories: [] },
          { title: 'File:Batch A3.jpg', missing: true },
          { title: 'File:Batch A4.jpg', missing: true },
        ],
      ],
      local: [
        [
          { title: 'File:Batch A3.jpg', categories: ['Fair use film posters'] },
          { title: 'File:Batch A4.jpg', missing: true },
        ],
      ],
    });
    const result = await getFilePageCategoriesBatch([
      'Batch A1.jpg',
      'Batch A2.jpg',
      'Batch A3.jpg',
      'Batch A4.jpg',
      'Batch A1.jpg',
    ]);
    expect(Object.fromEntries(result)).toEqual({
      'Batch A1.jpg': ['Nude photographs', 'Portraits'],
      'Batch A2.jpg': [],
      'Batch A3.jpg': ['Fair use film posters'],
      'Batch A4.jpg': [],
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({
      origin: 'local',
      titles: ['File:Batch A3.jpg', 'File:Batch A4.jpg'],
    });
  });

  it('merges continued category pages so no file is judged on a partial list', async () => {
    const calls = stubFilePages({
      commons: [
        [
          { title: 'File:Batch B1.jpg', categories: ['Landscapes'] },
          { title: 'File:Batch B2.jpg' },
        ],
        [
          { title: 'File:Batch B1.jpg', categories: ['Featured pictures'] },
          { title: 'File:Batch B2.jpg', categories: ['Erotic art'] },
        ],
      ],
    });
    const result = await getFilePageCategoriesBatch(['Batch B1.jpg', 'Batch B2.jpg']);
    expect(result.get('Batch B1.jpg')).toEqual(['Landscapes', 'Featured pictures']);
    expect(result.get('Batch B2.jpg')).toEqual(['Erotic art']);
    expect(calls.map((call) => call.continued)).toEqual([false, true]);
  });

  it('falls back to one lookup per file when the batched request fails', async () => {
    const calls = stubFilePages({
      failCommonsBatch: true,
      commons: [
        [
          { title: 'File:Batch C1.jpg', categories: ['Maps'] },
          { title: 'File:Batch C2.jpg', categories: ['Nude photographs'] },
        ],
      ],
    });
    const result = await getFilePageCategoriesBatch(['Batch C1.jpg', 'Batch C2.jpg']);
    expect(result.get('Batch C1.jpg')).toEqual(['Maps']);
    expect(result.get('Batch C2.jpg')).toEqual(['Nude photographs']);
    expect(calls.filter((call) => call.titles.length === 1)).toHaveLength(2);
  });

  it('rethrows a spent request budget instead of reporting unscreened images as clean', async () => {
    stubFilePages({ commons: [[{ title: 'File:Batch D1.jpg', categories: ['Maps'] }]] });
    const budget = createWikipediaRequestBudget({
      deadline: Date.now() + 60_000,
      maxRequests: 0,
      minIntervalMs: 1,
      concurrency: 3,
    });
    await expect(
      withWikipediaRequestBudget(budget, () => getFilePageCategoriesBatch(['Batch D1.jpg'])),
    ).rejects.toThrow(/budget/i);
  });

  it('aligns categories with profiles and skips overrides and imageless cards', async () => {
    const calls = stubFilePages({
      commons: [[{ title: 'File:Batch E1.jpg', categories: ['Portraits'] }]],
    });
    const result = await getImageFileCategoriesForProfiles([
      { pageImageFileName: null, isCustomArtwork: false },
      { pageImageFileName: 'Batch E1.jpg', isCustomArtwork: false },
      { pageImageFileName: 'Batch E-override.jpg', isCustomArtwork: true },
    ]);
    expect(result).toEqual([[], ['Portraits'], []]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.titles).toEqual(['File:Batch E1.jpg']);
  });
});

describe('streamed batches', () => {
  const art =
    'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Portrait.jpg/330px-Portrait.jpg';
  const intro = `Stream Person (born 1970) is a person who appears in tests. ${'More detail follows here. '.repeat(6)}`;

  it('attaches screened image categories to each card when asked', async () => {
    const titles = Array.from({ length: 25 }, (_, n) => `Screened ${String(n).padStart(2, '0')}`);
    const fileCalls: string[][] = [];
    stubWikimedia(
      titles.map((title, n) => ({
        title,
        revid: 6000 + n,
        pageimage: `Screened_${n}.jpg`,
        thumbnail: art.replace('Portrait', `Screened_${n}`),
        extract: intro,
      })),
    );
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (url.searchParams.get('prop') === 'categories') {
        const wanted = (url.searchParams.get('titles') ?? '').split('|');
        fileCalls.push(wanted);
        return Promise.resolve(
          jsonResponse({
            query: {
              pages: wanted.map((title) => ({
                ns: 6,
                title,
                categories: [{ ns: 14, title: `Category:About ${title}` }],
              })),
            },
          }),
        );
      }
      return inner(input, init);
    });
    const profiles = await getCardProfiles(titles, {
      ...window,
      batchSummary: true,
      withImageFileCategories: true,
      knownPageviews: new Map(titles.map((title) => [title, 10])),
    });
    expect(profiles.map((profile) => profile?.imageFileCategories)).toEqual(
      titles.map((_, n) => [`About File:Screened ${n}.jpg`]),
    );
    // One screening request per metrics batch (20 + 5 titles), not one per card.
    expect(fileCalls.map((call) => call.length).sort((a, b) => a - b)).toEqual([5, 20]);
  });

  it('leaves cards unscreened unless asked', async () => {
    stubWikimedia([{ title: 'Unscreened Card', revid: 6100, thumbnail: art, extract: intro }]);
    const [profile] = await getCardProfiles(['Unscreened Card'], { ...window, batchSummary: true });
    expect(profile).not.toHaveProperty('imageFileCategories');
  });

  it('stops the batch when the request budget runs out instead of returning half-built cards', async () => {
    stubWikimedia([{ title: 'Budget Cut Card', revid: 6200, extract: 'Too short.' }]);
    // One request is allowed: the metrics batch. The REST summary this short lead needs is not.
    const budget = createWikipediaRequestBudget({
      deadline: Date.now() + 60_000,
      maxRequests: 1,
      minIntervalMs: 1,
      concurrency: 3,
    });
    await expect(
      withWikipediaRequestBudget(budget, () =>
        getCardProfiles(['Budget Cut Card'], {
          ...window,
          batchSummary: true,
          knownPageviews: new Map([['Budget Cut Card', 10]]),
        }),
      ),
    ).rejects.toThrow(/budget/i);
  });

  it('rejects when a whole metrics batch is missing, after in-flight work settles', async () => {
    stubWikimedia([{ title: 'Present Batch Card', revid: 6300, thumbnail: art, extract: intro }]);
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      const titles = url.searchParams.get('titles') ?? '';
      if (url.pathname.includes('/w/api.php') && titles.includes('Ghost Title'))
        return Promise.resolve(
          jsonResponse({
            query: { pages: titles.split('|').map((title) => ({ title, missing: true })) },
          }),
        );
      return inner(input, init);
    });
    const titles = [
      ...Array.from({ length: 20 }, () => 'Present Batch Card'),
      ...Array.from({ length: 3 }, (_, n) => `Ghost Title ${n}`),
    ];
    await expect(getCardProfiles(titles, { ...window, batchSummary: true })).rejects.toThrow();
  });
});

describe('what a card keeps of its article', () => {
  const extract = `A subject with enough text. ${'More detail follows here. '.repeat(6)}`;
  it('keeps subjects before housekeeping categories, and reads coded characters', async () => {
    stubWikimedia([
      {
        title: 'Subject Card',
        revid: 6400,
        extract,
        pageprops: { displaytitle: 'Subject&#160;Card &#8211; &#x41;' },
        categories: [
          ...Array.from({ length: 25 }, (_, n) => ({
            title: `Category:Aaa housekeeping ${n}`,
            hidden: true,
          })),
          { title: 'Category:Articles with short description' },
          { title: 'Category:Greek gods' },
        ],
      },
    ]);
    const [profile] = await getCardProfiles(['Subject Card'], { ...window, batchSummary: true });
    expect(profile?.categories[0]).toBe('Greek gods');
    expect(profile?.displayTitle).toBe('Subject Card \u2013 A');
  });

  it('reads the visible categories to the end, subjects first', async () => {
    const asked: URL[] = [];
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      asked.push(url);
      const more = !url.searchParams.has('clcontinue');
      return jsonResponse({
        ...(more ? { continue: { clcontinue: '1|M', continue: '||' } } : {}),
        query: {
          pages: [
            {
              title: 'Palermo',
              categories: more
                ? [{ ns: 14, title: 'Category:1st births' }]
                : [{ ns: 14, title: 'Category:Phoenician colonies in Sicily' }],
            },
            { title: 'Gone', missing: true },
          ],
        },
      });
    });
    const found = await getSubjectCategories(['Palermo', 'Gone']);
    expect(found).toEqual(new Map([['Palermo', ['Phoenician colonies in Sicily', '1st births']]]));
    expect(asked).toHaveLength(2);
    expect(asked[0]!.searchParams.get('clshow')).toBe('!hidden');
  });

  it('refuses a page that is not an article', async () => {
    stubWikimedia([{ title: 'Odd space:Page', revid: 6500, ns: 118, extract }]);
    const [profile] = await getCardProfiles(['Odd space:Page'], { ...window, batchSummary: true });
    expect(profile).toBeNull();
  });
});

describe('early quality lookups and screening for a waiting player', () => {
  const art = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Early.jpg/330px-Early.jpg';
  const intro = `Early Person (born 1970) is a person who appears in tests. ${'More detail follows here. '.repeat(6)}`;

  /** Wraps the stub so chosen requests wait for a gate, recording the order requests start in. */
  function gateRequests(hold: (url: URL) => boolean) {
    const started: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      const prop = url.searchParams.get('prop') ?? '';
      started.push(
        url.href.includes('articlequality')
          ? 'quality'
          : prop === 'revisions'
            ? 'revision-ids'
            : prop === 'categories'
              ? 'screening'
              : prop.includes('revisions')
                ? 'metrics'
                : 'other',
      );
      if (hold(url)) await gate;
      return inner(input, init);
    });
    return { started, release };
  }

  it('starts quality lookups from a small revision request, before the metrics arrive', async () => {
    stubWikimedia([{ title: 'Early Quality', revid: 7001, thumbnail: art, extract: intro }]);
    const { started, release } = gateRequests((url) =>
      (url.searchParams.get('prop') ?? '').includes('categories|links'),
    );
    const building = getCardProfiles(['Early Quality'], {
      ...window,
      batchSummary: true,
      prefetchRevisions: true,
      knownPageviews: new Map([['Early Quality', 10]]),
    });
    // The large metrics request is still held, yet the quality lookup has already started.
    await vi.waitFor(() => expect(started).toContain('quality'));
    expect(started).toContain('revision-ids');
    release();
    const [profile] = await building;
    expect(profile?.wikiTitle).toBe('Early Quality');
  });

  it('makes no extra revision request unless asked', async () => {
    stubWikimedia([{ title: 'No Early Lookup', revid: 7002, thumbnail: art, extract: intro }]);
    const { started } = gateRequests(() => false);
    await getCardProfiles(['No Early Lookup'], { ...window, batchSummary: true });
    expect(started).not.toContain('revision-ids');
  });

  it('screens known images while quality lookups are still running', async () => {
    stubWikimedia([
      {
        title: 'Early Screening',
        revid: 7003,
        pageimage: 'Early.jpg',
        thumbnail: art,
        extract: intro,
      },
    ]);
    const { started, release } = gateRequests((url) => url.href.includes('articlequality'));
    const building = getCardProfiles(['Early Screening'], {
      ...window,
      batchSummary: true,
      withImageFileCategories: true,
      knownPageviews: new Map([['Early Screening', 10]]),
    });
    await vi.waitFor(() => expect(started).toContain('screening'));
    expect(started).toContain('quality');
    release();
    const [profile] = await building;
    expect(profile?.imageFileCategories).toEqual([]);
  });

  it('still screens artwork that only a fallback found', async () => {
    const requests = stubWikimedia([{ title: 'Late Screening', revid: 7004, extract: intro }]);
    const [profile] = await getCardProfiles(['Late Screening'], {
      ...window,
      batchSummary: true,
      withImageFileCategories: true,
      knownPageviews: new Map([['Late Screening', 10]]),
    });
    // No lead image: nothing to screen early, and the imageless card ends with an empty list.
    expect(requests).toContain('file-list');
    expect(profile?.imageFileCategories).toEqual([]);
  });
});

describe('requestKind', () => {
  it('labels REST routes and action API modules by wiki', async () => {
    const { requestKind } = await import('./wikipedia');
    expect(requestKind('https://en.wikipedia.org/api/rest_v1/page/summary/Paris')).toBe(
      'en:rest:page/summary',
    );
    expect(
      requestKind(
        'https://commons.wikimedia.org/w/api.php?action=query&prop=categories&titles=File%3AX.jpg',
      ),
    ).toBe('commons:query:categories');
    expect(
      requestKind(
        'https://en.wikipedia.org/w/api.php?action=query&prop=categories%7Clinks&continue=%7C%7C',
      ),
    ).toBe('en:query:categories|links:continue');
    expect(requestKind('not a url')).toBe('other');
  });
});
