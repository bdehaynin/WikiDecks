import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getArticleExtract: vi.fn() }));
vi.mock('@/lib/wikipedia', () => ({ getArticleExtract: mocks.getArticleExtract }));

import { GET } from './route';

afterEach(() => vi.clearAllMocks());

describe('GET /api/catalog/article-extract', () => {
  it('requires an article title', async () => {
    const response = await GET(new Request('http://localhost/api/catalog/article-extract'));
    expect(response.status).toBe(400);
    expect(mocks.getArticleExtract).not.toHaveBeenCalled();
  });

  it('returns the article lead with public caching', async () => {
    mocks.getArticleExtract.mockResolvedValue('A longer article lead.');
    const response = await GET(
      new Request('http://localhost/api/catalog/article-extract?title=Ada%20Lovelace'),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('s-maxage=86400');
    await expect(response.json()).resolves.toEqual({
      title: 'Ada Lovelace',
      extract: 'A longer article lead.',
    });
    expect(mocks.getArticleExtract).toHaveBeenCalledWith('Ada Lovelace');
  });
});
