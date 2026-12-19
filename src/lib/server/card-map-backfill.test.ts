import { describe, expect, it, vi } from 'vitest';
import { backfillCardMaps } from '@/lib/server/card-map-backfill';

function fakeClient(cards: Array<{ id: string; wikiTitle: string }>) {
  const updates: Array<{ ids: string[]; urls: string[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[]) => {
    if (sql.trim().startsWith('SELECT')) {
      const [after, limit] = params as [string, number];
      return { rows: cards.filter((card) => card.id > after).slice(0, limit), rowCount: 0 };
    }
    const [ids, urls] = params as [string[], string[]];
    updates.push({ ids, urls });
    return { rows: [], rowCount: ids.length };
  });
  return { client: { query } as never, updates, query };
}

const cards = Array.from({ length: 120 }, (_, index) => ({
  id: `c${String(index).padStart(3, '0')}`,
  wikiTitle: index % 3 === 0 ? `Village ${index}` : `Person ${index}`,
}));

const lookup = vi.fn(async (titles: readonly string[]) => {
  return new Map(
    titles
      .filter((title) => title.startsWith('Village'))
      .map((title) => [title, { lat: 10.12345, lon: 20.5 }] as const),
  );
});

describe('backfillCardMaps', () => {
  it('maps only cards whose article has coordinates, 50 at a time', async () => {
    const { client, updates } = fakeClient(cards);
    const result = await backfillCardMaps(client, { lookup });
    expect(lookup).toHaveBeenCalledTimes(3);
    expect(lookup.mock.calls.every(([titles]) => titles.length <= 50)).toBe(true);
    expect(result).toEqual({ checked: 120, mapped: 40, lastId: 'c119' });
    expect(updates.flatMap((update) => update.urls)[0]).toBe('/card-map/10.123,20.500.svg');
  });

  it('writes nothing on a dry run and honours the limit and resume point', async () => {
    const { client, updates } = fakeClient(cards);
    const result = await backfillCardMaps(client, {
      lookup,
      dryRun: true,
      limit: 30,
      afterId: 'c059',
    });
    expect(updates).toHaveLength(0);
    expect(result).toEqual({ checked: 30, mapped: 10, lastId: 'c089' });
  });
});
