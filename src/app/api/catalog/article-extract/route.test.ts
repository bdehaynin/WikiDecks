import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getArticleExtracts: vi.fn() }));
vi.mock('@/lib/wikipedia', () => ({ getArticleExtracts: mocks.getArticleExtracts }));

import { GET } from './route';

afterEach(() => vi.clearAllMocks());

describe('GET /api/catalog/article-extract', () => {
  it('requires an article title', async () => {
    const response = await GET(new Request('http://localhost/api/catalog/article-extract'));
    expect(response.status).toBe(400);
    expect(mocks.getArticleExtracts).not.toHaveBeenCalled();
  });

  it('returns the article lead with public caching', async () => {
    mocks.getArticleExtracts.mockResolvedValue({ 'Ada Lovelace': 'A longer article lead.' });
    const response = await GET(
      new Request('http://localhost/api/catalog/article-extract?title=Ada%20Lovelace'),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('s-maxage=86400');
    await expect(response.json()).resolves.toEqual({
      title: 'Ada Lovelace',
      extract: 'A longer article lead.',
    });
    expect(mocks.getArticleExtracts).toHaveBeenCalledWith(['Ada Lovelace']);
  });

  it('answers for several articles at once, 20 at most', async () => {
    mocks.getArticleExtracts.mockResolvedValue({ Kenya: 'A country.', 'A-ha': 'A band.' });
    const get = (titles: string[]) =>
      GET(
        new Request(
          `http://localhost/api/catalog/article-extract?titles=${encodeURIComponent(titles.join('|'))}`,
        ),
      );
    const response = await get(['Kenya', 'A-ha']);
    await expect(response.json()).resolves.toEqual({
      extracts: { Kenya: 'A country.', 'A-ha': 'A band.' },
    });
    expect(mocks.getArticleExtracts).toHaveBeenCalledWith(['Kenya', 'A-ha']);
    expect((await get(Array.from({ length: 21 }, (_, i) => `T${i}`))).status).toBe(400);
  });
});
