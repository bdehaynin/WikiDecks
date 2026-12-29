import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: vi.fn(), $queryRawUnsafe: vi.fn() } }));
vi.mock('./catalogue-ranked-search', () => ({ rankedSearch: vi.fn() }));
vi.mock('./catalogue-source-index', () => ({ getActiveSourceIndex: vi.fn() }));
import { prisma } from '@/lib/prisma';
import { getActiveSourceIndex } from './catalogue-source-index';
import { rankedSearch, type RankedArticle } from './catalogue-ranked-search';
import { browseCatalogue } from './catalogue-browse';
import { decodeBrowseChunk, type BrowseChunk } from './catalogue-browse-chunks';
import { normalizedTitle } from '@/lib/catalogue-browse';
import { computeAtk, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
const snapshot = 'a'.repeat(32);
const raw = prisma.$queryRawUnsafe as unknown as Mock<
  (sql: string, ...args: unknown[]) => Promise<BrowseChunk[]>
>;
function makeChunk(tier: RarityTier, title: string, id: number, sort = 'name'): BrowseChunk {
  const data = Buffer.from(JSON.stringify([[id, title, 123, 12345]]));
  const payload = deflateSync(data);
  const name =
    Buffer.from(normalizedTitle(title)).toString('hex') + '!' + String(id).padStart(12, '0');
  const key = sort === 'atk' ? String(computeAtk(12345, tier)).padStart(6, '0') + ':' + name : name;
  return {
    snapshot_id: snapshot,
    sort,
    rarity: tier,
    chunk_index: 0,
    card_count: 1,
    first_key: key,
    last_key: key,
    raw_bytes: data.length,
    sha256: createHash('sha256').update(payload).digest('hex'),
    payload,
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getActiveSourceIndex).mockResolvedValue({
    id: snapshot,
    eligibleArticles: 6,
    chunkSize: 4096,
    counts: Object.fromEntries(RARITY_TIERS.map((tier) => [tier, 1])) as Record<RarityTier, number>,
    thresholds: [],
    windowStart: new Date('2026-09-01'),
    windowEnd: new Date('2026-09-30'),
  });
  vi.mocked(prisma.$queryRaw).mockResolvedValue([{ snapshot_id: snapshot }]);
  raw.mockImplementation(async (_sql, ...args) => {
    const [, sort, tier, key] = args;
    const chunk = makeChunk(
      tier as RarityTier,
      tier === 'LEGENDARY' ? 'Éclair' : 'Beta',
      RARITY_TIERS.indexOf(tier as RarityTier) + 1,
      String(sort),
    );
    const desc = String(_sql).includes('first_key < $4');
    return !key || (desc ? chunk.first_key < String(key) : chunk.last_key > String(key))
      ? [chunk]
      : [];
  });
});
describe('indexed catalog paging', () => {
  it('excludes unselected rarities from statistics as well as the grid', async () => {
    const page = await browseCatalogue({
      q: '',
      rarities: ['RARE', 'LEGENDARY'],
      sort: 'rarity',
      limit: 10,
    });
    expect(page?.totalCount).toBe(2);
    expect(page?.countByRarity).toEqual({
      COMMON: 0,
      PC: 0,
      RARE: 1,
      SUPER_RARE: 0,
      ULTRA_RARE: 0,
      LEGENDARY: 1,
    });
    expect(page?.articles.map((article) => article.rarity)).toEqual(['LEGENDARY', 'RARE']);
  });
  it('browses rarest first and resumes without duplicating the cursor row', async () => {
    const first = await browseCatalogue({ q: '', rarities: [], sort: 'rarity', limit: 1 });
    expect(first?.articles[0]?.rarity).toBe('LEGENDARY');
    expect(first?.totalCount).toBe(6);
    const second = await browseCatalogue({
      q: '',
      rarities: [],
      sort: 'rarity',
      limit: 1,
      cursor: first?.nextCursor,
    });
    expect(second?.articles[0]?.rarity).toBe('ULTRA_RARE');
  });
  it('reads no rarity below the one that fills the page', async () => {
    const page = await browseCatalogue({ q: '', rarities: [], sort: 'rarity', limit: 1 });
    expect(page?.nextCursor).not.toBeNull();
    // LEGENDARY fills the page, ULTRA_RARE shows that there is a next one.
    expect(raw.mock.calls.map((call) => call[3])).toEqual(['LEGENDARY', 'ULTRA_RARE']);
  });
  it('merges selected rarity streams in name order and rejects stale filter cursors', async () => {
    const first = await browseCatalogue({
      q: '',
      rarities: ['COMMON', 'LEGENDARY'],
      sort: 'name-asc',
      limit: 1,
    });
    expect(first?.articles[0]?.wikiTitle).toBe('Beta');
    const second = await browseCatalogue({
      q: '',
      rarities: ['COMMON', 'LEGENDARY'],
      sort: 'name-asc',
      limit: 1,
      cursor: first?.nextCursor,
    });
    expect(second?.articles[0]?.wikiTitle).toBe('Éclair');
    expect(second?.nextCursor).toBeNull();
    await expect(
      browseCatalogue({
        q: '',
        rarities: [],
        sort: 'name-asc',
        limit: 1,
        cursor: first?.nextCursor,
      }),
    ).rejects.toThrow('filters changed');
  });
  it('uses bounded reads, validates cursors and does not fabricate DEF', async () => {
    const page = await browseCatalogue({ q: '', rarities: ['COMMON'], sort: 'atk-desc', limit: 5 });
    expect(page?.articles[0]?.atk).toBe(computeAtk(12345, 'COMMON'));
    expect(page?.articles[0]).not.toHaveProperty('def');
    expect(String(raw.mock.calls[0]?.[0])).toContain('LIMIT 2');
    await expect(
      browseCatalogue({ q: 'Dune', rarities: [], sort: 'atk-desc', limit: 1 }),
    ).rejects.toThrow('sorting');
    await expect(
      browseCatalogue({ q: '', rarities: [], sort: 'rarity', limit: 1, cursor: 'invalid' }),
    ).rejects.toThrow('cursor');
  });
  it('refuses corrupt blobs and mismatched boundary metadata', () => {
    const chunk = makeChunk('RARE', 'Unique corrupt test', 555);
    expect(() => decodeBrowseChunk({ ...chunk, sha256: '0'.repeat(64) })).toThrow('checksum');
    expect(() => decodeBrowseChunk({ ...chunk, raw_bytes: 1 })).toThrow('length');
    expect(() => decodeBrowseChunk({ ...chunk, first_key: 'wrong' })).toThrow('ordering');
  });
  it('pages through a search in every order, each article once', async () => {
    const article = (wikiTitle: string, rarity: RarityTier, pageviews: number, n: number) =>
      ({
        pageId: n,
        wikiTitle,
        rarity,
        pageviews,
        atk: n,
        playable: true,
        fit: 'words',
      }) as RankedArticle;
    const articles = [
      { ...article('Rome', 'RARE', 10, 1), fit: 'exact' as const },
      article('Ancient Rome', 'LEGENDARY', 90, -2),
      article('March on Rome', 'RARE', 50, 3),
    ];
    vi.mocked(rankedSearch).mockResolvedValue({ articles, capped: true });
    const orders = {
      best: ['Rome', 'Ancient Rome', 'March on Rome'],
      rarity: ['Ancient Rome', 'Rome', 'March on Rome'],
      'name-asc': ['Ancient Rome', 'March on Rome', 'Rome'],
      'name-desc': ['Rome', 'March on Rome', 'Ancient Rome'],
    };
    for (const [sort, expected] of Object.entries(orders)) {
      const titles: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await browseCatalogue({
          q: 'rome',
          rarities: [],
          sort: sort as keyof typeof orders,
          limit: 1,
          cursor,
        });
        expect(page).toMatchObject({ totalCount: 3, totalCountCapped: true });
        expect(page?.countByRarity).toMatchObject({ LEGENDARY: 1, RARE: 2, COMMON: 0 });
        titles.push(...page!.articles.map((one) => one.wikiTitle));
        cursor = page!.nextCursor;
      } while (cursor);
      expect(titles).toEqual(expected);
    }
  });
});
