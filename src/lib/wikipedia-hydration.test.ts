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
  getPageviewSummary,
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
  pageimage?: string;
  thumbnail?: string;
}

function metricsBody(pages: MetricsPage[]) {
  return {
    query: {
      pages: pages.map((page, index) => ({
        pageid: 5000 + index,
        title: page.title,
        ns: 0,
        length: 10000,
        ...(page.pageimage ? { pageimage: page.pageimage } : {}),
        ...(page.thumbnail ? { thumbnail: { source: page.thumbnail } } : {}),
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
      if (url.pathname.includes('/w/api.php')) {
        const prop = url.searchParams.get('prop') ?? '';
        if (prop === 'images|revisions') {
          requests.push('file-artwork');
          return jsonResponse({ query: { pages: [{ pageid: 1, title: 'x', images: [] }] } });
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
    const { startedAt } = await peakInFlight(3, 40);
    const sorted = [...startedAt].sort((a, b) => a - b);
    const gaps = sorted.slice(1).map((time, index) => time - sorted[index]!);
    // Timers can fire a few ms early under load; the pacing must still be clearly applied.
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(30);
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
