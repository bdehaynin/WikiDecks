import { describe, expect, it, vi } from 'vitest';
import { backfillCardPictures } from '@/lib/server/card-picture-backfill';

function fakeClient(cards: Array<Record<string, unknown>>) {
  const updates: unknown[][] = [];
  const query = vi.fn(async (sql: string, params: unknown[]) => {
    if (sql.trim().startsWith('SELECT')) {
      const [after, limit] = params as [string, number];
      return { rows: cards.filter((card) => String(card.id) > after).slice(0, limit), rowCount: 0 };
    }
    updates.push(params);
    return { rows: [], rowCount: (params[0] as string[]).length };
  });
  return { client: { query } as never, updates };
}

const card = (index: number, extra: Record<string, unknown> = {}) => ({
  id: `c${String(index).padStart(3, '0')}`,
  wikiTitle: `Person ${index}`,
  wikibaseItem: `Q${index}`,
  snippet: 'Actor',
  extract: 'An actor.',
  categories: ['Living people'],
  isSensitive: false,
  ...extra,
});

describe('backfillCardPictures', () => {
  it('sets the Wikidata picture where one exists and screens it like an import', async () => {
    const cards = Array.from({ length: 60 }, (_, index) => card(index));
    const { client, updates } = fakeClient(cards);
    const pictures = vi.fn(async (ids: readonly string[]) => {
      return new Map(
        ids.map((id) => [
          id,
          Number(id.slice(1)) % 10 === 0
            ? { url: `https://upload.wikimedia.org/${id}.jpg`, fileName: `${id}.jpg` }
            : null,
        ]),
      );
    });
    const fileCategories = vi.fn(
      async (names: readonly string[]) =>
        new Map(names.map((name) => [name, name === 'Q20.jpg' ? ['Erotic photographs'] : []])),
    );
    const result = await backfillCardPictures(client, { pictures, fileCategories });
    expect(pictures).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ checked: 60, pictured: 6, lastId: 'c059' });
    const [ids, urls, sensitive] = updates[0] as [string[], string[], boolean[]];
    expect(ids).toEqual(['c000', 'c010', 'c020', 'c030', 'c040']);
    expect(urls[1]).toBe('https://upload.wikimedia.org/Q10.jpg');
    expect(sensitive).toEqual([false, false, true, false, false]);
  });

  it('keeps a blurred card blurred and writes nothing on a dry run', async () => {
    const { client, updates } = fakeClient([card(1, { isSensitive: true })]);
    const result = await backfillCardPictures(client, {
      dryRun: true,
      pictures: async () =>
        new Map([['Q1', { url: 'https://upload.wikimedia.org/a.jpg', fileName: 'a.jpg' }]]),
      fileCategories: async () => new Map([['a.jpg', []]]),
    });
    expect(result.pictured).toBe(1);
    expect(updates).toHaveLength(0);
  });
});
