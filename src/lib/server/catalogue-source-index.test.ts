import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: vi.fn() } }));
import { prisma } from '@/lib/prisma';
import {
  decodeSourceIndexChunk,
  getSourceIndexBranchKey,
  getActiveSourceIndex,
  getThemedSourcePool,
  sampleSourceIndexArticle,
  sampleThemedSourceIndexArticle,
} from './catalogue-source-index';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
describe('source index runtime integrity', () => {
  it('never queries the index in Production even if a Preview branch flag leaks', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('NEON_BRANCH', 'vercel-preview');
    expect(await getActiveSourceIndex()).toBeNull();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
  it('enables Production only after its branch and explicit rollout flag are set', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('NEON_BRANCH', 'production');
    expect(getSourceIndexBranchKey()).toBeNull();
    vi.stubEnv('WIKIDECKS_SOURCE_INDEX_ENABLED', 'true');
    expect(getSourceIndexBranchKey()).toBe('production');
    vi.stubEnv('NEON_BRANCH', 'vercel-preview');
    expect(getSourceIndexBranchKey()).toBeNull();
  });
  it('decodes compact articles and rejects corruption, wrong counts and invalid numbers', () => {
    const raw = Buffer.from('1\t100\t800\tAlbert_Einstein\n');
    const payload = deflateSync(raw);
    const hash = createHash('sha256').update(payload).digest('hex');
    expect(decodeSourceIndexChunk(payload, hash, 1, raw.length)[0]).toEqual({
      pageId: 1,
      views: 100,
      articleBytes: 800,
      wikiTitle: 'Albert Einstein',
    });
    expect(() => decodeSourceIndexChunk(payload, 'bad', 1, raw.length)).toThrow('checksum');
    expect(() => decodeSourceIndexChunk(payload, hash, 2, raw.length)).toThrow('count');
    expect(() => decodeSourceIndexChunk(payload, hash, 1, 5)).toThrow('length');
    const invalid = Buffer.from('1\t\t800\tEarth\n');
    const compressed = deflateSync(invalid);
    expect(() =>
      decodeSourceIndexChunk(
        compressed,
        createHash('sha256').update(compressed).digest('hex'),
        1,
        invalid.length,
      ),
    ).toThrow('Invalid');
  });
  it('samples the last rank correctly across a partial final chunk', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    const raw = Buffer.from('1\t0\t800\tEarth\n');
    const payload = deflateSync(raw);
    vi.mocked(prisma.$queryRaw)
      .mockResolvedValueOnce([
        {
          id: 'snapshot',
          eligibleArticles: 4102,
          chunkSize: 4096,
          counts: { COMMON: 4097, PC: 1, RARE: 1, SUPER_RARE: 1, ULTRA_RARE: 1, LEGENDARY: 1 },
          thresholds: [
            { rarity: 'LEGENDARY', minPageviews: 500000 },
            { rarity: 'ULTRA_RARE', minPageviews: 150000 },
            { rarity: 'SUPER_RARE', minPageviews: 50000 },
            { rarity: 'RARE', minPageviews: 10000 },
            { rarity: 'PC', minPageviews: 1000 },
            { rarity: 'COMMON', minPageviews: 0 },
          ],
          windowStart: new Date('2026-09-01Z'),
          windowEnd: new Date('2026-09-30Z'),
        },
      ])
      .mockResolvedValueOnce([
        {
          payload,
          cardCount: 1,
          rawBytes: raw.length,
          sha256: createHash('sha256').update(payload).digest('hex'),
        },
      ]);
    expect(await sampleSourceIndexArticle('COMMON', () => 4096)).toMatchObject({
      wikiTitle: 'Earth',
    });
    expect(prisma.$queryRaw).toHaveBeenLastCalledWith(expect.anything(), 'snapshot', 'COMMON', 1);
    await expect(sampleSourceIndexArticle('COMMON', () => 4097)).rejects.toThrow(
      'Invalid source rank',
    );
  });

  describe('themed draws', () => {
    const raw = Buffer.from('1\t0\t800\tGolden_eagle\n');
    const payload = deflateSync(raw);
    const indexRow = {
      id: 'snapshot',
      eligibleArticles: 4102,
      chunkSize: 4096,
      counts: { COMMON: 4097, PC: 1, RARE: 1, SUPER_RARE: 1, ULTRA_RARE: 1, LEGENDARY: 1 },
      thresholds: [
        { rarity: 'LEGENDARY', minPageviews: 500000 },
        { rarity: 'ULTRA_RARE', minPageviews: 150000 },
        { rarity: 'SUPER_RARE', minPageviews: 50000 },
        { rarity: 'RARE', minPageviews: 10000 },
        { rarity: 'PC', minPageviews: 1000 },
        { rarity: 'COMMON', minPageviews: 0 },
      ],
      windowStart: new Date('2026-09-01Z'),
      windowEnd: new Date('2026-09-30Z'),
    };

    function mockDatabase(primaryCounts: Array<{ rarity: string; count: number }>) {
      const tables: string[] = [];
      vi.mocked(prisma.$queryRaw).mockImplementation((async (strings: TemplateStringsArray) => {
        const sql = strings.join('?');
        if (sql.includes('catalogue_index_snapshots')) return [indexRow];
        if (sql.includes('catalogue_index_chunks')) {
          return [
            {
              payload,
              cardCount: 1,
              rawBytes: raw.length,
              sha256: createHash('sha256').update(payload).digest('hex'),
            },
          ];
        }
        for (const table of [
          'themed_pack_primary_source_counts',
          'themed_pack_source_counts',
          'themed_pack_primary_source_articles',
          'themed_pack_source_articles',
        ]) {
          if (!sql.includes(`"${table}"`)) continue;
          tables.push(table);
          if (table === 'themed_pack_primary_source_counts') return primaryCounts;
          if (table === 'themed_pack_source_counts') return [{ rarity: 'COMMON', count: 9 }];
          return [{ sourceRank: 0 }];
        }
        throw new Error(`Unexpected query: ${sql}`);
      }) as never);
      return tables;
    }

    it('draws a multi-theme card only from its primary pack', async () => {
      vi.stubEnv('VERCEL_ENV', 'preview');
      const tables = mockDatabase([{ rarity: 'COMMON', count: 3 }]);
      const pool = await getThemedSourcePool('nature-environment');
      expect(pool).toEqual({ scope: 'primary', counts: { COMMON: 3 } });
      const article = await sampleThemedSourceIndexArticle(
        'nature-environment',
        () => 0,
        new Set(),
        pool,
      );
      expect(article).toMatchObject({ rarity: 'COMMON', themeRank: 0, sourceRank: 0 });
      expect(tables).toEqual([
        'themed_pack_primary_source_counts',
        'themed_pack_primary_source_articles',
      ]);
    });

    it('falls back to every membership when no primary ranks were built', async () => {
      vi.stubEnv('VERCEL_ENV', 'preview');
      const tables = mockDatabase([]);
      const pool = await getThemedSourcePool('science-technology');
      expect(pool).toEqual({ scope: 'all', counts: { COMMON: 9 } });
      await sampleThemedSourceIndexArticle('science-technology', () => 0, new Set(), pool);
      expect(tables).toEqual([
        'themed_pack_primary_source_counts',
        'themed_pack_source_counts',
        'themed_pack_source_articles',
      ]);
    });
  });
});
