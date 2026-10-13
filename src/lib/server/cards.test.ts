import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { packDrawCursor, getPackDrawPool } from './cards';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: vi.fn(), card: { findMany: vi.fn() } } }));
vi.mock('@/lib/wikipedia', () => ({ getCardProfiles: vi.fn() }));

const queryRaw = vi.mocked(prisma.$queryRaw);

beforeEach(() => {
  vi.resetAllMocks();
  process.env.DATABASE_URL = 'postgresql://preview.test/neondb';
  queryRaw.mockResolvedValueOnce([] as never); // the cached availability probe
});

describe('indexed pack draw pool', () => {
  it('generates a deterministic v4 cursor independently for each rarity', () => {
    const common = packDrawCursor('audit-seed', 'COMMON');
    expect(common).toBe(packDrawCursor('audit-seed', 'COMMON'));
    expect(common).not.toBe(packDrawCursor('audit-seed-2', 'COMMON'));
    expect(common).not.toBe(packDrawCursor('audit-seed', 'LEGENDARY'));
    expect(common).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('uses a seeded, indexed cursor per rarity and caps candidates by pack size', async () => {
    queryRaw.mockResolvedValueOnce([
      {
        id: 'common-a',
        wikiTitle: 'Common A',
        displayTitle: 'Common A',
        snippet: 'A card.',
        imageUrl: null,
        customImageUrl: null,
        rarity: 'COMMON',
        atk: 30,
        def: 40,
        pageviews: 10,
        categories: [],
        pageUrl: null,
        isSensitive: false,
      },
      {
        id: 'legendary-a',
        wikiTitle: 'Legendary A',
        displayTitle: 'Legendary A',
        snippet: 'A rare card.',
        imageUrl: null,
        customImageUrl: null,
        rarity: 'LEGENDARY',
        atk: 300,
        def: 400,
        pageviews: 100,
        categories: [],
        pageUrl: null,
        isSensitive: false,
      },
    ] as never);

    const pool = await getPackDrawPool({ seed: 'pack-seed', maxCards: 99 });
    expect(pool.source).toBe('database');
    expect(pool.totalCount).toBe(2);
    expect(pool.cards.map((card) => card.id)).toEqual(['common-a', 'legendary-a']);

    const [strings, ...values] = queryRaw.mock.calls.at(-1) as [TemplateStringsArray, ...unknown[]];
    const sql = strings.join('?');
    expect(sql).toContain('CROSS JOIN LATERAL');
    expect(sql).toContain('UNION ALL');
    expect(sql).toContain('c."drawKey" >= rc.cursor');
    expect(sql).toContain('c."drawKey" < rc.cursor');
    expect(values.slice(0, 6)).toEqual([
      packDrawCursor('pack-seed', 'COMMON'),
      packDrawCursor('pack-seed', 'PC'),
      packDrawCursor('pack-seed', 'RARE'),
      packDrawCursor('pack-seed', 'SUPER_RARE'),
      packDrawCursor('pack-seed', 'ULTRA_RARE'),
      packDrawCursor('pack-seed', 'LEGENDARY'),
    ]);
    expect(values.slice(-3)).toEqual([15, 15, 15]);
  });

  it('uses smaller limits for smaller packs', async () => {
    queryRaw.mockResolvedValueOnce([] as never);
    await getPackDrawPool({ seed: 'starter-seed', maxCards: 5 });

    const values = queryRaw.mock.calls.at(-1)?.slice(1);
    expect(values?.slice(-3)).toEqual([5, 5, 5]);
  });
});
