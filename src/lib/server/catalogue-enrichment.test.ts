import { describe, expect, it, vi } from 'vitest';
import { createWikimediaBatchClient, WikimediaBatchBudgetError } from './catalogue-enrichment';
const sourcePage = {
  pageid: 1,
  ns: 0,
  title: 'Example',
  lastrevid: 123,
  extract: 'Example is an article about a subject. More content here.',
  pageprops: { 'wikibase-shortdesc': 'Example subject' },
  pageimage: 'Example.jpg',
  thumbnail: {
    source:
      'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Example.jpg/640px-Example.jpg',
  },
  categories: [{ title: 'Category:Examples' }],
};
function client(responses: Response[]) {
  const fetcher = vi.fn();
  for (const response of responses) fetcher.mockResolvedValueOnce(response);
  const pause = vi.fn(async () => {});
  return { fetcher, pause, api: createWikimediaBatchClient({ fetcher, pause, minDelayMs: 0 }) };
}
describe('bulk catalog enrichment', () => {
  it('yields long cooldowns even in the long-running worker', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response('', { status: 429, headers: { 'Retry-After': '600' } }));
    const pause = vi.fn(async () => {});
    const api = createWikimediaBatchClient({
      fetcher,
      pause,
      deadline: Date.now() + 3300000,
      maxBackoffMs: 60000,
    });
    await expect(api.enrich([{ pageId: 1, wikiTitle: 'Example' }])).rejects.toMatchObject({
      retryAt: expect.any(Number),
    });
    expect(pause).not.toHaveBeenCalled();
  });
  it('stops requests if the worker loses its database heartbeat', async () => {
    const fetcher = vi.fn();
    const api = createWikimediaBatchClient({
      fetcher,
      beforeRequest: async () => {
        throw new Error('Connection lost');
      },
    });
    await expect(api.enrich([{ pageId: 1, wikiTitle: 'Example' }])).rejects.toThrow(
      'Connection lost',
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('yields long Retry-After values instead of overrunning a scheduled function', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response('', { status: 429, headers: { 'Retry-After': '3600' } }));
    const pause = vi.fn(async () => {});
    const api = createWikimediaBatchClient({ fetcher, pause, deadline: Date.now() + 60000 });
    await expect(api.enrich([{ pageId: 1, wikiTitle: 'Example' }])).rejects.toMatchObject({
      status: 429,
      retryAt: expect.any(Number),
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(pause).not.toHaveBeenCalled();
  });
  it('never commits partial artwork when the per-run HTTP budget is exhausted', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ query: { pages: [sourcePage] } }));
    const api = createWikimediaBatchClient({ fetcher, minDelayMs: 0, maxRequests: 1 });
    await expect(api.enrich([{ pageId: 1, wikiTitle: 'Example' }])).rejects.toBeInstanceOf(
      WikimediaBatchBudgetError,
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('skips deleted page IDs that no longer have a title', async () => {
    const { api } = client([Response.json({ query: { pages: [{ pageid: 1, missing: true }] } })]);
    const result = await api.enrich([{ pageId: 1, wikiTitle: 'Deleted article' }]);
    expect(result.previews).toEqual([]);
    expect(result.unavailable).toBe(1);
  });
  it('does not apply another case-sensitive file title’s screening to an image', async () => {
    const { api } = client([
      Response.json({ query: { pages: [sourcePage] } }),
      Response.json({ query: { pages: [{ title: 'File:EXAMPLE.jpg', categories: [] }] } }),
    ]);
    const result = await api.enrich([{ pageId: 1, wikiTitle: 'Example' }]);
    expect(result.previews[0]?.imageUrl).toBeNull();
  });
  it('gets metadata in batches and screens the actual file categories', async () => {
    const { api, fetcher } = client([
      Response.json({ query: { pages: [sourcePage] } }),
      Response.json({
        query: {
          pages: [{ title: 'File:Example.jpg', categories: [{ title: 'Category:Nudity' }] }],
        },
      }),
    ]);
    const result = await api.enrich([{ pageId: 1, wikiTitle: 'Example' }]);
    expect(result.previews).toHaveLength(1);
    expect(result.previews[0]?.imageUrl).toContain('Example.jpg');
    expect(result.previews[0]?.isSensitive).toBe(true);
    expect(result.previews[0]?.snippet).toBe('Example subject');
    expect(result.previews[0]).not.toHaveProperty('def');
    expect(result.previews[0]).not.toHaveProperty('qScore');
    expect(new URL(fetcher.mock.calls[0]![0]).searchParams.get('pageids')).toBe('1');
    expect(new URL(fetcher.mock.calls[0]![0]).searchParams.get('maxlag')).toBe('5');
  });
  it('honors Retry-After and recovers from maxlag without losing the batch', async () => {
    const { api, pause } = client([
      new Response('', { status: 429, headers: { 'Retry-After': '7' } }),
      Response.json({ error: { code: 'maxlag' } }),
      Response.json({
        query: { pages: [{ ...sourcePage, pageimage: undefined, thumbnail: undefined }] },
      }),
    ]);
    expect((await api.enrich([{ pageId: 1, wikiTitle: 'Example' }])).previews).toHaveLength(1);
    expect(pause).toHaveBeenCalledWith(7000);
    expect(pause).toHaveBeenCalledWith(4000);
  });
  it('retains no unverified artwork after a screening failure', async () => {
    const { api } = client([
      Response.json({ query: { pages: [sourcePage] } }),
      new Response('', { status: 403 }),
    ]);
    const result = await api.enrich([{ pageId: 1, wikiTitle: 'Example' }]);
    expect(result.previews[0]?.imageUrl).toBeNull();
    expect(result.previews[0]?.artworkChecked).toBe(false);
    expect(result.artworkPending).toBe(1);
  });
  it('rejects chrome images and newly ineligible pages', async () => {
    const { api, fetcher } = client([
      Response.json({
        query: {
          pages: [
            {
              ...sourcePage,
              pageimage: 'OOjs_UI_icon_edit-ltr.svg',
              thumbnail: { source: 'https://upload.wikimedia.org/OOjs_UI_icon_edit-ltr.svg' },
            },
            { pageid: 2, ns: 0, title: 'Ambiguous', pageprops: { disambiguation: '' } },
          ],
        },
      }),
    ]);
    const result = await api.enrich([
      { pageId: 1, wikiTitle: 'Example' },
      { pageId: 2, wikiTitle: 'Ambiguous' },
    ]);
    expect(result.previews[0]?.imageUrl).toBeNull();
    expect(result.unavailable).toBe(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('preserves file-category continuation and fails closed on repeated upstream errors', async () => {
    const { api } = client([
      Response.json({ query: { pages: [sourcePage] } }),
      Response.json({
        query: {
          pages: [{ title: 'File:Example.jpg', categories: [{ title: 'Category:Examples' }] }],
        },
        continue: { clcontinue: 'more', continue: '||' },
      }),
      Response.json({
        query: {
          pages: [{ title: 'File:Example.jpg', categories: [{ title: 'Category:Nudity' }] }],
        },
      }),
    ]);
    expect((await api.enrich([{ pageId: 1, wikiTitle: 'Example' }])).previews[0]?.isSensitive).toBe(
      true,
    );
    const { api: failing } = client(
      Array.from({ length: 5 }, () => new Response('', { status: 503 })),
    );
    await expect(failing.enrich([{ pageId: 1, wikiTitle: 'Example' }])).rejects.toThrow(
      'not committed',
    );
  });
});
