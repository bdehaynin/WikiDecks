import { afterEach, describe, expect, it, vi } from 'vitest';

import { SEARCH_SLOTS, SEARCH_TURN_MS, takeSearchTurn, titleStartsWith } from './catalogue-search';
import { tookTooLong } from './transaction-errors';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: {} }));

describe('titleStartsWith', () => {
  it('asks for ranges of the title indexes', () => {
    expect(titleStartsWith('10')).toEqual([
      { displayTitle: { gte: '10', lt: '11' } },
      { wikiTitle: { gte: '10', lt: '11' } },
    ]);
    // Never half of a two-part character, which PostgreSQL refuses.
    expect(titleStartsWith('\ud7ff')[0]).toEqual({
      displayTitle: { gte: '\ud7ff', lt: '\ue000' },
    });
  });
});

describe('tookTooLong', () => {
  it('knows a statement timeout from other errors', () => {
    expect(tookTooLong({ code: 'P2010', message: 'Raw query failed. Code: `57014`.' })).toBe(true);
    expect(
      tookTooLong({ meta: { driverAdapterError: { cause: { originalCode: '57014' } } } }),
    ).toBe(true);
    expect(tookTooLong(new Error('connection refused'))).toBe(false);
    expect(tookTooLong(null)).toBe(false);
  });
});

describe('takeSearchTurn', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs a few searches at once, the next as one ends, and gives up after a while', async () => {
    vi.useFakeTimers();
    const started: number[] = [];
    const ends: Array<() => void> = [];
    const search = (n: number) =>
      takeSearchTurn(() => {
        started.push(n);
        return new Promise<string>((resolve) => ends.push(() => resolve('found')));
      }, 'busy');
    const running = Array.from({ length: SEARCH_SLOTS }, (_, n) => search(n));
    const next = search(100);
    const last = search(200);
    expect(started).toHaveLength(SEARCH_SLOTS);

    ends[0]!();
    await expect(running[0]).resolves.toBe('found');
    expect(started.at(-1)).toBe(100);

    await vi.advanceTimersByTimeAsync(SEARCH_TURN_MS);
    await expect(last).resolves.toBe('busy');
    expect(started).not.toContain(200);

    ends.forEach((end) => end());
    await expect(next).resolves.toBe('found');
    // Every slot is free again, also after a search that failed.
    await expect(takeSearchTurn(() => Promise.reject(new Error('down')), 'busy')).rejects.toThrow();
    await expect(
      Promise.all(Array.from({ length: SEARCH_SLOTS }, () => takeSearchTurn(async () => 1, 0))),
    ).resolves.toEqual(Array(SEARCH_SLOTS).fill(1));
  });
});
