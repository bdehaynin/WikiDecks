import { describe, expect, it, vi } from 'vitest';
import { recheckBlurredCards } from '@/lib/server/blur-recheck';

const picture = (name: string) =>
  `https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/${name}/330px-${name}?utm_source=x`;

const cards = [
  {
    id: 'c1',
    wikiTitle: 'Joan of Arc',
    categories: ['15th-century executions'],
    image: 'Joan.jpg',
  },
  { id: 'c2', wikiTitle: 'Blue Movie', categories: ['Erotic films'], image: 'Blue.jpg' },
  { id: 'c3', wikiTitle: 'Venus', categories: [], image: 'Venus_nude.jpg' },
  { id: 'c4', wikiTitle: 'Unreadable', categories: [], image: 'Gone.jpg' },
  { id: 'c5', wikiTitle: 'Letter card', categories: [], image: null },
].map(({ image, ...card }) => ({
  ...card,
  snippet: 'About it',
  extract: 'It mentions an execution.',
  imageUrl: image ? picture(image) : null,
}));

function fakeClient() {
  const updates: unknown[][] = [];
  const query = vi.fn(async (sql: string, params: unknown[]) => {
    if (sql.trim().startsWith('SELECT')) {
      const [after, limit] = params as [string, number];
      return { rows: cards.filter((card) => card.id > after).slice(0, limit) };
    }
    updates.push(params);
    return { rows: [] };
  });
  return { client: { query } as never, updates };
}

const fileCategories = vi.fn(
  async (names: readonly string[]) =>
    new Map(
      names.map((name) => [
        name,
        name === 'Venus nude.jpg'
          ? ['Nudity in art']
          : name === 'Gone.jpg'
            ? []
            : name === 'Blue.jpg'
              ? ['1969 in film']
              : ['Paintings'],
      ]),
    ),
);

describe('recheckBlurredCards', () => {
  it('clears harmless cards and keeps adult, nude and unreadable ones blurred', async () => {
    const { client, updates } = fakeClient();
    const result = await recheckBlurredCards(client, { fileCategories });
    expect(updates).toEqual([[['c1', 'c5']]]);
    expect(result).toMatchObject({ checked: 5, cleared: 2, lastId: 'c5' });
    // Every picture is looked up: a harmless one can clear an article with an adult word.
    expect(fileCategories).toHaveBeenCalledWith([
      'Joan.jpg',
      'Blue.jpg',
      'Venus nude.jpg',
      'Gone.jpg',
    ]);
  });

  it('writes nothing on a dry run', async () => {
    const { client, updates } = fakeClient();
    const result = await recheckBlurredCards(client, { fileCategories, dryRun: true });
    expect(result.clearedTitles).toEqual(['Joan of Arc', 'Letter card']);
    expect(updates).toEqual([]);
  });
});
