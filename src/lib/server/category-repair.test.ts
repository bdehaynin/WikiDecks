import { describe, expect, it, vi } from 'vitest';
import { mayHaveLostSubjects, repairCategories } from '@/lib/server/category-repair';

const housekeeping = Array.from({ length: 20 }, (_, n) => `Articles with problem ${n}`);
const subjects = Array.from({ length: 25 }, (_, n) => `Subject ${n}`);

interface Row {
  id: string;
  wikiTitle: string;
  categories: string[];
  primaryCategory: string | null;
}

const row = (id: string, categories: string[], primaryCategory: string | null = null): Row => ({
  id,
  wikiTitle: `Card ${id}`,
  categories,
  primaryCategory,
});

function fakeClient(cards: Row[], failures: string[] = []) {
  const written: Array<{ id: string; fixed: string[]; primary: string | null }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.trim().startsWith('SELECT')) {
      const [after, limit] = params as [string, number];
      return { rows: cards.filter((card) => card.id > after).slice(0, limit), rowCount: 0 };
    }
    if (sql.startsWith('VACUUM')) return { rows: [], rowCount: null };
    const code = failures.shift();
    if (code) throw Object.assign(new Error('conflict'), { code });
    const batch = JSON.parse(params[0] as string) as typeof written;
    written.push(...batch);
    return { rows: [], rowCount: batch.length };
  });
  return { client: { query } as never, written, query };
}

describe('mayHaveLostSubjects', () => {
  it('spots a full list with housekeeping before a subject, and an empty one', () => {
    expect(mayHaveLostSubjects([])).toBe(true);
    expect(mayHaveLostSubjects(housekeeping)).toBe(true);
    expect(mayHaveLostSubjects([...housekeeping.slice(1), 'Sicily'])).toBe(true);
  });

  it('spots a list whose only subjects come before the housekeeping by the alphabet', () => {
    expect(
      mayHaveLostSubjects(['1963 establishments in Africa', ...housekeeping.slice(0, 19)]),
    ).toBe(true);
  });

  it('leaves alone lists that were not cut, or were cut after the subjects', () => {
    expect(mayHaveLostSubjects(['Articles with maps', 'Sicily'])).toBe(false);
    expect(mayHaveLostSubjects(subjects.slice(0, 20))).toBe(false);
    expect(mayHaveLostSubjects([...subjects.slice(0, 15), ...housekeeping.slice(0, 5)])).toBe(
      false,
    );
  });
});

describe('repairCategories', () => {
  it('stores the subjects of damaged cards and asks Wikipedia about no other', async () => {
    const { client, written } = fakeClient([
      row('a', housekeeping),
      row('b', ['Rivers of France'], 'Rivers of France'),
      row('c', [...housekeeping.slice(1), 'Subject 9'], 'Subject 9'),
      row('d', ['American football teams', '1908 births']),
      row('e', housekeeping),
    ]);
    const lookup = vi.fn(
      async () =>
        new Map([
          ['Card a', subjects],
          ['Card c', subjects.slice(0, 10)],
        ]),
    );
    const result = await repairCategories(client, { subjects: lookup });
    expect(lookup).toHaveBeenCalledExactlyOnceWith(['Card a', 'Card c', 'Card e']);
    // "Card e" has no article any more, so it keeps what it has.
    expect(written.map(({ id, fixed, primary }) => [id, fixed, primary])).toEqual([
      ['a', subjects.slice(0, 20), 'Subject 0'],
      ['c', subjects.slice(0, 10), 'Subject 9'],
      ['d', ['American football teams', '1908 births'], 'American football teams'],
    ]);
    expect(result).toEqual({ scanned: 5, damaged: 4, repaired: 3, lastId: 'e' });
  });

  it('stops at the limit on a card it can start again after', async () => {
    const cards = ['a', 'b', 'c'].map((id) => row(id, housekeeping));
    const { client } = fakeClient(cards);
    const lookup = async (titles: readonly string[]) =>
      new Map(titles.map((title) => [title, ['Sicily']]));
    const first = await repairCategories(client, { subjects: lookup, limit: 2 });
    expect(first).toMatchObject({ damaged: 2, lastId: 'b' });
    const rest = await repairCategories(client, { subjects: lookup, afterId: 'b' });
    expect(rest).toMatchObject({ damaged: 1, lastId: 'c' });
  });

  it('tries again when another writer got in the way, and writes nothing on a dry run', async () => {
    const lookup = async () => new Map([['Card a', ['Sicily']]]);
    const busy = fakeClient([row('a', housekeeping)], ['40P01', '57014']);
    expect(await repairCategories(busy.client, { subjects: lookup })).toMatchObject({
      repaired: 1,
    });
    const dry = fakeClient([row('a', housekeeping)]);
    await repairCategories(dry.client, { subjects: lookup, dryRun: true });
    expect(dry.query.mock.calls.every(([sql]) => sql.trim().startsWith('SELECT'))).toBe(true);
  });
});
