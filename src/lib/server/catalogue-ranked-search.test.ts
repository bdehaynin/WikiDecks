import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: vi.fn(), $queryRawUnsafe: vi.fn() } }));
vi.mock('./catalogue-search', () => ({ withinTime: vi.fn((query: () => unknown) => query()) }));
vi.mock('./search-redirect', () => ({ redirectOf: vi.fn(async () => null) }));
vi.mock('./catalogue-browse-chunks', () => ({ decodeBrowseChunk: vi.fn() }));
vi.mock('./plain-search', () => ({ plainMatches: vi.fn(), plainTitleSql: vi.fn() }));

import { prisma } from '@/lib/prisma';
import { decodeBrowseChunk } from './catalogue-browse-chunks';
import { RANKED_LIMIT, rankedSearch, wordPatterns } from './catalogue-ranked-search';
import { withinTime } from './catalogue-search';
import { plainMatches } from './plain-search';
import { redirectOf } from './search-redirect';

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

  it('goes by the rarity of the card, unless it was made from an older index', async () => {
    vi.mocked(prisma.$queryRawUnsafe).mockResolvedValue([{ rarity: 'PC' }] as never);
    vi.mocked(decodeBrowseChunk).mockReturnValue(
      ['Kangla Fort', 'Kangla Sha'].map((title, n) => [
        Buffer.from(title.toLowerCase()).toString('hex'),
        n + 1,
        title,
        208,
        5_000,
      ]),
    );
    reads.mockResolvedValue([
      { ...card('Kangla Fort', 182, 'COMMON'), indexId: 'now' },
      { ...card('Kangla Sha', 182, 'COMMON'), indexId: 'before' },
    ] as never);
    const { articles } = await rankedSearch('kangla', [], 'now');
    expect(Object.fromEntries(articles.map((one) => [one.wikiTitle, one.rarity]))).toEqual({
      'Kangla Fort': 'COMMON',
      'Kangla Sha': 'PC',
    });
    expect((await rankedSearch('kangla', ['PC'], 'now')).articles).toHaveLength(1);
  });

  it('gives each word its own pattern', () => {
    expect(wordPatterns("U2's Boy (.*", false)).toEqual({
      long: ['\\mboy'],
      short: ['\\mu2', '\\ms'],
    });
    expect(wordPatterns('rome', true).long).toEqual(['\\mrome(s|es)?\\M']);
  });
});

describe('what a search means', () => {
  /** Answers each query from these cards by the text it asks for, as the database would. */
  const holding = (...cards: ReturnType<typeof card>[]) =>
    reads.mockImplementation((async (strings: TemplateStringsArray, ...values: unknown[]) => {
      if (strings.join('').includes('AS title'))
        return cards.map((one) => ({ title: one.wikiTitle, pageviews: one.pageviews }));
      const asked = JSON.stringify(values).toLowerCase();
      return cards.filter((one) =>
        one.wikiTitle
          .toLowerCase()
          .split(' ')
          .some((word) => asked.includes(word)),
      );
    }) as never);

  beforeEach(() => {
    vi.clearAllMocks();
    reads.mockReset();
    vi.mocked(plainMatches).mockResolvedValue([]);
    vi.mocked(redirectOf).mockResolvedValue(null);
  });

  it('knows nicknames and numbers written the other way', async () => {
    holding(card('World War II', 500_000), card('Cristiano Ronaldo', 400_000));
    expect((await titles('ww2', [], null))[0]).toBe('World War II');
    expect((await titles('world war 2', [], null))[0]).toBe('World War II');
    expect(await titles('cr7', [], null)).toEqual(['Cristiano Ronaldo']);
    expect(redirectOf).not.toHaveBeenCalled();
  });

  it('asks Wikipedia for a name with no good answer', async () => {
    holding(card('Beyoncé', 300_000));
    vi.mocked(redirectOf).mockResolvedValueOnce('Beyoncé');
    expect(await titles('queen b', [], null)).toEqual(['Beyoncé']);
  });

  it('lets a word being typed be, unless it is an abbreviation', async () => {
    reads.mockResolvedValueOnce([card('Napoleon', 336_000, 'LEGENDARY')] as never);
    vi.mocked(redirectOf).mockResolvedValueOnce('Naples');
    expect(await titles('napo', [], null)).toEqual(['Napoleon']);
    reads.mockResolvedValueOnce([card('Ciara', 90_000)] as never);
    reads.mockResolvedValueOnce([card('Central Intelligence Agency', 80_000)] as never);
    vi.mocked(redirectOf).mockResolvedValueOnce('Central Intelligence Agency');
    expect(await titles('cia', [], null)).toEqual(['Central Intelligence Agency']);
    reads.mockResolvedValueOnce([card('FBI (TV series)', 90_000)] as never);
    reads.mockResolvedValueOnce([card('Federal Bureau of Investigation', 80_000)] as never);
    vi.mocked(redirectOf).mockResolvedValueOnce('Federal Bureau of Investigation');
    expect(await titles('fbi', [], null)).toEqual([
      'Federal Bureau of Investigation',
      'FBI (TV series)',
    ]);
  });

  it('corrects a misspelling, but not a word that is in a title', async () => {
    holding(card('Albert Einstein', 300_000), card('Rome', 100_000), card('Romo', 5_000));
    expect(await titles('einstien', [], null)).toEqual(['Albert Einstein']);
    expect(await titles('romo', [], null)).toEqual(['Romo']);
  });

  it('answers with what was typed when Wikipedia or the correction fails', async () => {
    reads.mockResolvedValue([card('Newag', 300)] as never);
    expect(await titles('newag', [], null)).toEqual(['Newag']);
  });
});
