import { describe, expect, it, vi } from 'vitest';

import { titleStartsWith, tookTooLong } from './catalogue-search';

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
