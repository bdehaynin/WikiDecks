import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: vi.fn(), $queryRawUnsafe: vi.fn() } }));
vi.mock('./catalogue-source-index', () => ({ getActiveSourceIndex: vi.fn() }));
import { prisma } from '@/lib/prisma';
import { getActiveSourceIndex } from './catalogue-source-index';
import { browseCatalogue, decodeBrowseChunk, type BrowseChunk } from './catalogue-browse';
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
  it('adds cards found further on in the title, once each, on every page', async () => {
    const beta = makeChunk('RARE', 'Beta', 3);
    raw.mockImplementation(async (sql, ...args) => {
      if (sql.includes('GROUP BY')) return [];
      if (sql.includes('sort=$2'))
        return args[2] === 'RARE' &&
          (!args[3] ||
            (sql.includes('first_key < $4')
              ? beta.first_key < String(args[3])
              : beta.last_key > String(args[3])))
          ? [beta]
          : [];
      return [beta];
    });
    const inside = [
      { wikiTitle: 'The Beta Band', rarity: 'RARE' as const, pageviews: 50, atk: 777 },
      { wikiTitle: 'Beta', rarity: 'LEGENDARY' as const, pageviews: 60, atk: 888 },
      { wikiTitle: 'Alpha beta', rarity: 'COMMON' as const, pageviews: 5, atk: 11 },
    ];
    for (const sort of ['rarity', 'name-asc', 'name-desc'] as const) {
      const titles: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await browseCatalogue({
          q: 'beta',
          rarities: ['RARE'],
          sort,
          limit: 1,
          cursor,
          inside,
        });
        expect(page?.totalCount).toBe(2);
        titles.push(...page!.articles.map((article) => article.wikiTitle));
        if (page!.articles[0]?.wikiTitle === 'The Beta Band')
          expect(page!.articles[0]).toMatchObject({ atk: 777, rarity: 'RARE' });
        cursor = page!.nextCursor;
      } while (cursor);
      expect([...titles].sort()).toEqual(['Beta', 'The Beta Band']);
    }
  });
  it('by rarity, shows the closest titles first', async () => {
    raw.mockImplementation(async (sql, ...args) =>
      sql.includes('GROUP BY') || (sql.includes('sort=$2') && args[2] !== 'RARE')
        ? []
        : [makeChunk('RARE', 'Paris', 3)],
    );
    const page = await browseCatalogue({
      q: 'paris',
      rarities: ['RARE'],
      sort: 'rarity',
      limit: 10,
      inside: ['Catacombs of Paris', 'The Paris Review', 'Archbishop of Paris'].map(
        (wikiTitle) => ({
          wikiTitle,
          rarity: 'RARE' as const,
          pageviews: 1,
          atk: 1,
        }),
      ),
    });
    expect(page?.articles.map((article) => article.wikiTitle)).toEqual([
      'Paris',
      'The Paris Review',
      'Archbishop of Paris',
      'Catacombs of Paris',
    ]);
  });
});
