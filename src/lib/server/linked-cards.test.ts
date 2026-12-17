import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { card: { findMany: vi.fn() } } }));
vi.mock('@/lib/wikipedia', () => ({ fetchMediaWikiJson: vi.fn() }));

import { prisma } from '@/lib/prisma';
import { fetchMediaWikiJson } from '@/lib/wikipedia';
import { linkedDeckCardIds, linkedTitles } from './linked-cards';

beforeEach(() => vi.resetAllMocks());

describe('links inside a battle deck', () => {
  it('asks Wikipedia once, only for links between the deck’s own articles', async () => {
    vi.mocked(fetchMediaWikiJson).mockResolvedValue({
      query: {
        pages: [
          { title: 'Albert Einstein', links: [{ title: 'Theory of relativity' }] },
          { title: 'Theory of relativity' },
          { title: 'Banana' },
        ],
      },
    });
    const linked = await linkedTitles(['Albert_Einstein', 'Theory of relativity', 'Banana']);
    expect([...linked].sort()).toEqual(['Albert Einstein', 'Theory of relativity']);
    expect(fetchMediaWikiJson).toHaveBeenCalledTimes(1);
    const params = vi.mocked(fetchMediaWikiJson).mock.calls[0]![0];
    expect(params).toMatchObject({
      prop: 'links',
      titles: 'Albert Einstein|Theory of relativity|Banana',
      pltitles: 'Albert Einstein|Theory of relativity|Banana',
    });
  });

  it('needs at least two articles and ignores a page linking to itself', async () => {
    expect((await linkedTitles(['Banana'])).size).toBe(0);
    expect(fetchMediaWikiJson).not.toHaveBeenCalled();
    vi.mocked(fetchMediaWikiJson).mockResolvedValue({
      query: { pages: [{ title: 'Banana', links: [{ title: 'Banana' }] }, { title: 'Apple' }] },
    });
    expect((await linkedTitles(['Banana', 'Apple'])).size).toBe(0);
  });

  it('maps linked articles back to catalogue card ids', async () => {
    vi.mocked(prisma.card.findMany).mockResolvedValue([
      { id: 'c1', wikiTitle: 'Albert_Einstein' },
      { id: 'c2', wikiTitle: 'Theory_of_relativity' },
      { id: 'c3', wikiTitle: 'Banana' },
    ] as never);
    vi.mocked(fetchMediaWikiJson).mockResolvedValue({
      query: {
        pages: [{ title: 'Theory of relativity', links: [{ title: 'Albert Einstein' }] }],
      },
    });
    expect(await linkedDeckCardIds(['c1', 'c2', 'c3'])).toEqual(['c1', 'c2']);
  });
});
