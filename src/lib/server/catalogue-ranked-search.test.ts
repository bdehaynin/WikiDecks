import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: vi.fn(), $queryRawUnsafe: vi.fn() } }));
vi.mock('./catalogue-search', () => ({ withinTime: vi.fn((query: () => unknown) => query()) }));
vi.mock('./plain-search', () => ({ plainMatches: vi.fn(), plainTitleSql: vi.fn() }));

import { prisma } from '@/lib/prisma';
import { RANKED_LIMIT, rankedSearch, wordPatterns } from './catalogue-ranked-search';
import { withinTime } from './catalogue-search';
import { plainMatches } from './plain-search';

const card = (wikiTitle: string, pageviews = 9, rarity = 'RARE') => ({
  wikiTitle,
  pageviews,
  rarity,
  atk: 1,
});
const reads = vi.mocked(prisma.$queryRaw);
const titles = async (...args: Parameters<typeof rankedSearch>) =>
  (await rankedSearch(...args)).articles.map((article) => article.wikiTitle);

describe('rankedSearch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reads.mockReset();
    vi.mocked(plainMatches).mockResolvedValue([]);
  });

  it('joins both ways of searching, each card once, and keeps the answer for the next page', async () => {
    vi.mocked(plainMatches).mockResolvedValue(['id']);
    reads.mockResolvedValue([card('Spider-Man')] as never);
    expect(await titles('spider man', [], null)).toEqual(['Spider-Man']);
    const before = reads.mock.calls.length;
    expect(await titles('Spider Man', [], null)).toEqual(['Spider-Man']);
    // A complete answer is filtered by rarity without asking again.
    expect(await titles('spider man', ['LEGENDARY'], null)).toEqual([]);
    expect(reads).toHaveBeenCalledTimes(before);
  });

  it('compares famous titles letter by letter when no good answer was found', async () => {
    reads.mockResolvedValueOnce([card('ACDC Lane', 900)] as never);
    reads.mockResolvedValueOnce([card('AC/DC', 196_000, 'LEGENDARY')] as never);
    expect(await titles('acdc', [], null)).toEqual(['AC/DC', 'ACDC Lane']);
    reads.mockClear();
    reads.mockResolvedValueOnce([card('Napoleon', 336_000, 'LEGENDARY')] as never);
    expect(await titles('napol', [], null)).toEqual(['Napoleon']);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it('fails without keeping the failure', async () => {
    reads.mockRejectedValueOnce(new Error('down'));
    await expect(rankedSearch('beatles', [], null)).rejects.toThrow('down');
    reads.mockResolvedValue([card('The Beatles')] as never);
    expect(await titles('beatles', [], null)).toEqual(['The Beatles']);
  });

  it('asks for whole words only when look-alikes took all the room', async () => {
    const lookAlikes = Array.from({ length: RANKED_LIMIT - 1 }, (_, n) => card(`Romero ${n}`));
    reads.mockResolvedValueOnce([card('Rome', 100_000), ...lookAlikes] as never);
    reads.mockResolvedValueOnce([card('Rome', 100_000), card('Treaty of Rome')] as never);
    const found = await rankedSearch('rome', [], null);
    expect(found.articles.map((one) => one.wikiTitle)).toEqual(['Rome', 'Treaty of Rome']);
    expect(found.capped).toBe(false);
  });

  it('reads only the popular cards for a word the text index is slow for', async () => {
    vi.mocked(withinTime).mockResolvedValueOnce(null);
    reads.mockResolvedValue([card('The The', 9, 'SUPER_RARE')] as never);
    const found = await rankedSearch('the the', [], null);
    expect(found).toMatchObject({ capped: true, articles: [{ wikiTitle: 'The The' }] });
  });

  it('gives each word its own pattern', () => {
    expect(wordPatterns("U2's Boy (.*", false)).toEqual({
      long: ['\\mboy'],
      short: ['\\mu2', '\\ms'],
    });
    expect(wordPatterns('rome', true).long).toEqual(['\\mrome(s|es)?\\M']);
  });
});
