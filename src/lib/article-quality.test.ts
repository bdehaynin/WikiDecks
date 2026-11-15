import { afterEach, describe, expect, it, vi } from 'vitest';
import { getArticleQuality, parseArticleQuality } from './article-quality';

const payload = (rev: number, GA: unknown, FA: unknown) => ({
  enwiki: { scores: { [rev]: { articlequality: { score: { probability: { GA, FA } } } } } },
});
afterEach(() => vi.unstubAllGlobals());
describe('article quality', () => {
  it('reads only the requested revision and rounds GA+FA', () => {
    expect(parseArticleQuality(payload(42, 0.4342148266, 0.452804574), 42)).toEqual({
      qScore: 88.7,
      source: 'enwiki-articlequality:GA+FA',
    });
    expect(parseArticleQuality(payload(43, 0.5, 0.5), 42).source).toBe('fallback');
  });
  it.each([null, {}, payload(42, '0.5', 0.1), payload(42, -0.1, 0.1), payload(42, 0.8, 0.8)])(
    'falls back on invalid predictions',
    (value) => {
      expect(parseArticleQuality(value, 42)).toEqual({ qScore: 25, source: 'fallback' });
    },
  );
  it('preserves a genuine zero prediction', () =>
    expect(parseArticleQuality(payload(42, 0, 0), 42).qScore).toBe(0));
  it('does not call upstream without a revision', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect((await getArticleQuality()).qScore).toBe(25);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('deduplicates concurrent requests and caches successful revisions', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => payload(142, 0.2, 0.3) });
    vi.stubGlobal('fetch', fetchMock);
    await Promise.all([getArticleQuality(142), getArticleQuality(142)]);
    expect((await getArticleQuality(142)).qScore).toBe(50);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ body: JSON.stringify({ rev_id: 142 }) }),
    );
  });
  it('retries an unavailable model on a later refresh', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('timeout'));
    vi.stubGlobal('fetch', fetchMock);
    expect((await getArticleQuality(143)).qScore).toBe(25);
    await getArticleQuality(143);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('article quality retries', () => {
  const ok = (rev: number) => ({ ok: true, status: 200, json: async () => payload(rev, 0.2, 0.3) });

  it('does not retry by default, so interactive callers add no latency', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 503 });
    vi.stubGlobal('fetch', fetchMock);
    expect((await getArticleQuality(9001)).source).toBe('fallback');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries transient failures and returns the real score when a retry succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 429 })
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockResolvedValueOnce(ok(9002));
    vi.stubGlobal('fetch', fetchMock);
    const quality = await getArticleQuality(9002, { retries: 2 });
    expect(quality).toEqual({ qScore: 50, source: 'enwiki-articlequality:GA+FA' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('gives up with the fallback after the allowed retries', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    vi.stubGlobal('fetch', fetchMock);
    expect((await getArticleQuality(9003, { retries: 1 })).source).toBe('fallback');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a permanent client error', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 400 });
    vi.stubGlobal('fetch', fetchMock);
    expect((await getArticleQuality(9004, { retries: 2 })).source).toBe('fallback');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
