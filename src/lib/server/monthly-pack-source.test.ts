import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getMonthlyPackTitles,
  MONTHLY_SAMPLE_POINTS,
  MONTHLY_TITLES_PER_POINT,
} from './monthly-pack-source';

const { fetchSource } = vi.hoisted(() => ({ fetchSource: vi.fn() }));
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock('./after-response', () => ({
  afterResponse: vi.fn((_label: string, task: () => Promise<unknown>) => task()),
}));
vi.mock('@/lib/wikipedia', () => ({
  fetchMediaWikiJson: (...args: unknown[]) => fetchSource(...args),
}));

const september = {
  month: '2026-09',
  name: 'September 2026',
  start: '2026-09-01T00:00:00.000Z',
  end: '2026-10-01T00:00:00.000Z',
};

/** A deterministic stand-in for the pack's seeded random. */
function sequence(...values: number[]) {
  let index = 0;
  return () => values[index++ % values.length]!;
}

describe('getMonthlyPackTitles', () => {
  beforeEach(() => fetchSource.mockReset());

  it('reads the permanent page-creation log for new main-namespace articles', async () => {
    fetchSource.mockResolvedValue({ query: { logevents: [] } });
    await getMonthlyPackTitles(september, sequence(0.5));
    const params = fetchSource.mock.calls[0]?.[0];
    expect(params).toMatchObject({
      list: 'logevents',
      letype: 'create',
      lenamespace: '0',
      ledir: 'older',
      leend: '2026-09-01T00:00:00.000Z',
      lelimit: String(MONTHLY_TITLES_PER_POINT),
    });
    expect(params).not.toHaveProperty('list', 'recentchanges');
  });

  it('samples places spread across the whole month, and reads one more for a later pack', async () => {
    fetchSource.mockResolvedValue({ query: { logevents: [] } });
    await getMonthlyPackTitles(september, sequence(0, 0.5, 0.999, 0.3));
    expect(fetchSource).toHaveBeenCalledTimes(MONTHLY_SAMPLE_POINTS + 1);
    const starts = fetchSource.mock.calls.map((call) => Date.parse(call[0].lestart)).sort();
    const days = starts.map((time) => new Date(time).getUTCDate());
    // From the first day to the last, not bunched at the end of the month.
    expect(days[0]).toBe(1);
    expect(days.at(-1)).toBe(30);
    for (const time of starts) {
      expect(time).toBeGreaterThanOrEqual(Date.parse(september.start));
      expect(time).toBeLessThan(Date.parse(september.end));
    }
  });

  it('keeps unique article titles from inside the month only', async () => {
    fetchSource.mockResolvedValue({
      query: {
        logevents: [
          { ns: 0, title: 'New Article A', timestamp: '2026-09-12T12:00:00Z' },
          { ns: 1, title: 'Talk:New Article', timestamp: '2026-09-12T12:00:00Z' },
          { ns: 0, timestamp: '2026-09-12T11:00:00Z' },
          { ns: 0, title: 'Outside Month', timestamp: '2026-10-01T00:00:00Z' },
          { ns: 0, title: 'New Article B', timestamp: '2026-09-30T23:59:59Z' },
        ],
      },
    });
    const titles = await getMonthlyPackTitles(september, sequence(0.1, 0.3, 0.5, 0.7, 0.9, 0.95));
    expect(titles).toEqual(['New Article A', 'New Article B']);
  });
});
