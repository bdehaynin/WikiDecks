import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: vi.fn() } }));
import { prisma } from '@/lib/prisma';
import {
  decodeSourceIndexChunk,
  getSourceIndexBranchKey,
  getActiveSourceIndex,
  sampleSourceIndexArticle,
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
});
