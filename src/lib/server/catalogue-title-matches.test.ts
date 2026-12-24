import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: vi.fn() } }));
vi.mock('./catalogue-search', () => ({ withinTime: vi.fn((query: () => unknown) => query()) }));
vi.mock('./plain-search', () => ({ plainMatches: vi.fn() }));

import { prisma } from '@/lib/prisma';
import { catalogueTitleMatches } from './catalogue-title-matches';
import { plainMatches } from './plain-search';

const spider = { wikiTitle: 'Spider-Man', rarity: 'LEGENDARY', pageviews: 9, atk: 1 };

describe('catalogueTitleMatches', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(plainMatches).mockResolvedValue([]);
  });

  it('joins both ways of searching, each card once, and keeps the answer for the next page', async () => {
    vi.mocked(plainMatches).mockResolvedValue(['id']);
    vi.mocked(prisma.$queryRaw).mockResolvedValue([spider]);
    expect(await catalogueTitleMatches('spider man', [])).toEqual([spider]);
    const reads = vi.mocked(prisma.$queryRaw).mock.calls.length;
    expect(await catalogueTitleMatches('Spider Man', [])).toEqual([spider]);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(reads);
  });

  it('answers nothing rather than fail, and tries again next time', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(prisma.$queryRaw).mockRejectedValueOnce(new Error('down'));
    expect(await catalogueTitleMatches('beatles', [])).toEqual([]);
    vi.mocked(prisma.$queryRaw).mockResolvedValue([spider]);
    expect(await catalogueTitleMatches('beatles', [])).toEqual([spider]);
  });

  it('does not search for one letter', async () => {
    expect(await catalogueTitleMatches('a', [])).toEqual([]);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});
