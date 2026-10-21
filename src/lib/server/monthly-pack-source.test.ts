import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getMonthlyPackTitles } from './monthly-pack-source';

const { fetchSource } = vi.hoisted(() => ({ fetchSource: vi.fn() }));
vi.mock('@/lib/wikipedia', () => ({
  fetchMediaWikiJson: (...args: unknown[]) => fetchSource(...args),
}));

describe('getMonthlyPackTitles', () => {
  beforeEach(() => fetchSource.mockReset());

  it('requests only new main-namespace pages in the exact edition month and follows continuation', async () => {
    fetchSource
      .mockResolvedValueOnce({
        query: {
          recentchanges: [
            { ns: 0, title: 'New Article A', timestamp: '2026-09-12T12:00:00Z' },
            { ns: 1, title: 'Talk:New Article', timestamp: '2026-09-12T12:00:00Z' },
            { ns: 0, title: 'Outside Month', timestamp: '2026-10-01T00:00:00Z' },
          ],
        },
        continue: { rccontinue: 'cursor', continue: '-||' },
      })
      .mockResolvedValueOnce({
        query: {
          recentchanges: [{ ns: 0, title: 'New Article B', timestamp: '2026-09-30T23:59:59Z' }],
        },
      });

    const titles = await getMonthlyPackTitles({
      month: '2026-09',
      name: 'September 2026',
      start: '2026-09-01T00:00:00.000Z',
      end: '2026-10-01T00:00:00.000Z',
    });

    expect(titles).toEqual(['New Article A', 'New Article B']);
    expect(fetchSource).toHaveBeenCalledTimes(2);
    expect(fetchSource.mock.calls[0]?.[0]).toMatchObject({
      list: 'recentchanges',
      rctype: 'new',
      rcnamespace: '0',
      rcend: '2026-09-01T00:00:00.000Z',
      rcdir: 'older',
      rclimit: 'max',
    });
    expect(fetchSource.mock.calls[1]?.[0]).toMatchObject({
      rccontinue: 'cursor',
      continue: '-||',
    });
  });
});
