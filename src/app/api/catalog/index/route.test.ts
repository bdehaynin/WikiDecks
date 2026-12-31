import { beforeEach, expect, it, vi } from 'vitest';

const { browse, findMany, query } = vi.hoisted(() => ({
  browse: vi.fn(),
  findMany: vi.fn(),
  query: vi.fn(),
}));
vi.mock('@/lib/server/catalogue-browse', () => ({
  browseCatalogue: browse,
  CatalogueCursorError: class extends Error {},
}));
vi.mock('@/lib/prisma', () => ({
  prisma: { card: { findMany }, $queryRawUnsafe: query },
}));

import { GET } from './route';

const article = (pageId: number, wikiTitle: string) => ({
  pageId,
  wikiTitle,
  rarity: 'COMMON',
  pageviews: 10,
  atk: 100,
});
const card = (wikiTitle: string) => ({
  id: wikiTitle,
  wikiTitle,
  displayTitle: wikiTitle,
  snippet: 'An article',
  imageUrl: null,
  customImageUrl: null,
  rarity: 'COMMON',
  atk: 100,
  def: 100,
});
const read = async () => (await GET(new Request('http://test/api/catalog/index'))).json();

beforeEach(() => {
  vi.resetAllMocks();
  browse.mockResolvedValue({
    snapshotId: 's1',
    articles: [article(1, 'Kenya'), article(2, 'Violin')],
  });
  query.mockResolvedValue([
    { page_id: 2, snippet: 'Bowed instrument', image_url: null, is_sensitive: true },
  ]);
});

it('reads no previews when every article has its card', async () => {
  findMany.mockResolvedValue([card('Kenya'), card('Violin')]);
  const { articles } = await read();
  expect(query).not.toHaveBeenCalled();
  expect(articles.map((entry: { card: { id: string } }) => entry.card.id)).toEqual([
    'Kenya',
    'Violin',
  ]);
});

it('reads the preview of an article that is not a card yet', async () => {
  findMany.mockResolvedValue([card('Kenya')]);
  const { articles } = await read();
  expect(query).toHaveBeenCalledWith(expect.any(String), 's1', [2]);
  expect(articles[0].preview).toBeNull();
  expect(articles[1]).toMatchObject({
    card: null,
    preview: { snippet: 'Bowed instrument', isSensitive: true },
  });
});
