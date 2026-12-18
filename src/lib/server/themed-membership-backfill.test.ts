import { describe, expect, it, vi } from 'vitest';

import { backfillThemedMemberships, type BackfillClient } from './themed-membership-backfill';

function fakeClient(batches: Array<{ rewritten: number; last_id: string | null }>) {
  const calls: Array<{ sql: string; params?: unknown[] }> = [];
  const client: BackfillClient = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params });
      if (sql.startsWith('VACUUM')) return { rows: [], rowCount: null };
      const next = batches.shift() ?? { rewritten: 0, last_id: null };
      return { rows: [next], rowCount: 1 } as never;
    }) as BackfillClient['query'],
  };
  return { client, calls };
}

describe('backfillThemedMemberships', () => {
  it('pages by id until no row is left and reports the total', async () => {
    const { client, calls } = fakeClient([
      { rewritten: 2, last_id: 'b' },
      { rewritten: 1, last_id: 'c' },
    ]);
    const progress: number[] = [];
    const total = await backfillThemedMemberships(client, 'v1', {
      batchSize: 2,
      vacuumEvery: 0,
      onProgress: (n) => progress.push(n),
    });
    expect(total).toBe(3);
    expect(progress).toEqual([2, 3]);
    expect(calls.map((call) => call.params)).toEqual([
      ['v1', '', 2],
      ['v1', 'b', 2],
      ['v1', 'c', 2],
    ]);
    expect(calls[0]!.sql).toContain('LIMIT $3');
  });

  it('vacuums between batches instead of letting dead rows pile up', async () => {
    const { client, calls } = fakeClient([
      { rewritten: 3, last_id: 'c' },
      { rewritten: 3, last_id: 'f' },
    ]);
    await backfillThemedMemberships(client, 'v1', { batchSize: 3, vacuumEvery: 3 });
    expect(calls.filter((call) => call.sql.startsWith('VACUUM'))).toHaveLength(2);
  });
});
