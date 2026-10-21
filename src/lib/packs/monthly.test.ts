import { describe, expect, it } from 'vitest';
import { getMonthlyEdition, getMonthlyEditions, MONTHLY_PACK_COST } from './monthly';

describe('monthly booster editions', () => {
  it('costs 100 WikiCoins', () => {
    expect(MONTHLY_PACK_COST).toBe(100);
  });

  it('keeps the three latest completed releases and sources each from the prior month', () => {
    expect(getMonthlyEditions(new Date('2026-10-21T12:00:00.000Z'))).toEqual([
      {
        month: '2026-09',
        name: 'September 2026',
        start: '2026-09-01T00:00:00.000Z',
        end: '2026-10-01T00:00:00.000Z',
      },
      {
        month: '2026-08',
        name: 'August 2026',
        start: '2026-08-01T00:00:00.000Z',
        end: '2026-09-01T00:00:00.000Z',
      },
      {
        month: '2026-07',
        name: 'July 2026',
        start: '2026-07-01T00:00:00.000Z',
        end: '2026-08-01T00:00:00.000Z',
      },
    ]);
    expect(getMonthlyEdition('2026-06', new Date('2026-10-21T12:00:00Z'))).toBeNull();
  });

  it('handles year boundaries', () => {
    expect(
      getMonthlyEditions(new Date('2026-01-15T00:00:00.000Z')).map((item) => item.month),
    ).toEqual(['2025-12', '2025-11', '2025-10']);
  });
});
