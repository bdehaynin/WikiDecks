import { describe, expect, it, vi } from 'vitest';
import { repickCardPictures } from '@/lib/server/card-picture-repick';

const thumb = (file: string) =>
  `https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/${file}/1280px-${file}?utm_source=en.wikipedia.org&utm_campaign=imageinfo`;

const card = (id: string, file: string, extra: Record<string, unknown> = {}) => ({
  id,
  wikiTitle: `Article ${id}`,
  imageUrl: thumb(file),
  snippet: 'Video game',
  extract: 'A game.',
  categories: ['2011 video games'],
  isSensitive: false,
  ...extra,
});

function fakeClient(cards: Array<ReturnType<typeof card>>) {
  const updates: unknown[][] = [];
  const query = vi.fn(async (sql: string, params: unknown[]) => {
    if (sql.startsWith('SELECT id FROM')) return { rows: cards.map(({ id }) => ({ id })) };
    if (sql.startsWith('SELECT'))
      return { rows: cards.filter(({ id }) => (params[0] as string[]).includes(id)) };
    updates.push(params);
    return { rows: [], rowCount: (params[0] as string[]).length };
  });
  return { client: { query } as never, updates, query };
}

const sources = {
  wikitext: async (titles: readonly string[]) => new Map(titles.map((title) => [title, title])),
  pictures: async (articles: ReadonlyArray<{ title: string; wikitext: string }>) =>
    new Map(
      articles.map(({ title }) => [
        title,
        title === 'Article nothing'
          ? null
          : {
              url: thumb(title === 'Article blood' ? 'Blood.jpg' : 'First.jpg'),
              fileName: title === 'Article blood' ? 'Blood.jpg' : 'First.jpg',
            },
      ]),
    ),
  fileCategories: async (names: readonly string[]) =>
    new Map(names.map((name) => [name, name === 'Blood.jpg' ? ['Erotic photographs'] : []])),
};

describe('repickCardPictures', () => {
  it('changes only cards whose article shows another picture first, and screens it', async () => {
    const { client, updates } = fakeClient([
      card('wrong', '2016 fan.jpg'),
      card('right', 'First.jpg'),
      card('nothing', 'Kept.jpg'),
      card('blood', 'Old.jpg'),
      card('blurred', 'Old.jpg', { isSensitive: true }),
    ]);

    const result = await repickCardPictures(client, { rarities: ['LEGENDARY'], ...sources });

    expect(result).toEqual({ checked: 5, changed: 3, unread: 0, lastId: 'blurred' });
    const [ids, , sensitive, previous] = updates[0] as [string[], string[], boolean[], string[]];
    expect(ids).toEqual(['wrong', 'blood', 'blurred']);
    expect(sensitive).toEqual([false, true, true]);
    expect(previous[0]).toBe(thumb('2016 fan.jpg'));
  });

  it('reports the changes and writes nothing on a dry run, 20 cards at a time', async () => {
    const cards = Array.from({ length: 45 }, (_, index) => card(`c${index}`, 'Old.jpg'));
    const { client, updates, query } = fakeClient(cards);
    const onChange = vi.fn();

    const result = await repickCardPictures(client, {
      rarities: ['LEGENDARY'],
      dryRun: true,
      onChange,
      ...sources,
    });

    expect(result.changed).toBe(45);
    expect(onChange).toHaveBeenCalledWith({
      wikiTitle: 'Article c0',
      from: 'Old.jpg',
      to: 'First.jpg',
    });
    expect(updates).toHaveLength(0);
    expect(query).toHaveBeenCalledTimes(4);
  });

  it('counts the articles Wikipedia did not give, and leaves their cards alone', async () => {
    const { client, updates } = fakeClient([card('a', 'Old.jpg')]);
    const result = await repickCardPictures(client, {
      rarities: ['LEGENDARY'],
      ...sources,
      wikitext: async () => new Map(),
    });
    expect(result).toMatchObject({ checked: 1, changed: 0, unread: 1 });
    expect(updates).toHaveLength(0);
  });
});
