import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { createRandom, hashSeed } from '@/lib/packs';
import { packDrawSlots, getPackDrawPool } from './cards';
import { RARITY_TIERS } from '@/lib/scoring';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: vi.fn(), card: { findMany: vi.fn() } } }));
vi.mock('@/lib/wikipedia', () => ({ getCardProfiles: vi.fn() }));

const queryRaw = vi.mocked(prisma.$queryRaw);

beforeEach(() => {
  vi.resetAllMocks();
  process.env.DATABASE_URL = 'postgresql://preview.test/neondb';
  queryRaw.mockResolvedValueOnce([] as never); // cached availability probe
});

describe('uniform indexed pack draw pool', () => {
  it('returns a deterministic, distinct sample of dense ranks per rarity', () => {
    const common = packDrawSlots('audit-seed', 'COMMON', 10_000, 5);
    expect(common).toEqual(packDrawSlots('audit-seed', 'COMMON', 10_000, 5));
    expect(common).toHaveLength(5);
    expect(new Set(common).size).toBe(5);
    expect(common.every((slot) => slot >= 0 && slot < 10_000)).toBe(true);
    expect(common).not.toEqual(packDrawSlots('audit-seed-2', 'COMMON', 10_000, 5));
    expect(common).not.toEqual(packDrawSlots('audit-seed', 'LEGENDARY', 10_000, 5));
  });

  it('returns every slot for a scarce tier and caps larger pack requests at 15', () => {
    expect(packDrawSlots('scarce', 'COMMON', 3, 5)).toEqual([0, 1, 2]);
    expect(packDrawSlots('large', 'COMMON', 500, 99)).toHaveLength(15);
    expect(packDrawSlots('empty', 'COMMON', 0, 5)).toEqual([]);
  });

  it('samples cards without fixed-catalogue UUID-gap bias', () => {
    const cardCount = 1_000;
    const trials = 100_000;
    const frequencies = new Uint32Array(cardCount);

    for (let trial = 0; trial < trials; trial += 1) {
      const seed = `distribution:${trial}`;
      const candidateSlots = packDrawSlots(seed, 'COMMON', cardCount, 5);
      const choose = createRandom(hashSeed(`selection:${seed}`));
      const selected = candidateSlots[Math.floor(choose() * candidateSlots.length)];
      const index = selected ?? 0;
      frequencies[index] = (frequencies[index] ?? 0) + 1;
    }

    const mean = trials / cardCount;
    const chiSquared = [...frequencies].reduce(
      (sum, frequency) => sum + (frequency - mean) ** 2 / mean,
      0,
    );
    expect(chiSquared).toBeLessThan(1_200);
  });

  it('resolves sampled ranks through the dense slot primary key', async () => {
    queryRaw.mockResolvedValueOnce(
      RARITY_TIERS.map((rarity, index) => ({ rarity, count: index === 0 ? 100 : 2 })) as never,
    );
    queryRaw.mockResolvedValueOnce([
      {
        id: 'common-a',
        wikiTitle: 'Common A',
        displayTitle: 'Common A',
        snippet: 'A card.',
        extract: 'The opening paragraph.',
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

    expect(pool.cards[0]?.extract).toBe('The opening paragraph.');

    const [strings, ...values] = queryRaw.mock.calls.at(-1) as [TemplateStringsArray, ...unknown[]];
    const sql = strings.join('?');
    expect(sql).toContain('c.extract');
    expect(sql).toContain('JOIN "pack_draw_slots"');
    expect(sql).toContain('draw_slot.slot = sampled.slot');
    expect(sql).not.toContain('drawKey');
    const arrays = values.slice(-6) as number[][];
    expect(arrays.map((slots) => slots.length)).toEqual([15, 2, 2, 2, 2, 2]);
    expect(arrays[0]).toEqual(packDrawSlots('pack-seed', 'COMMON', 100, 15));
  });
});

describe('when the database does not answer', () => {
  it('gives no cards, and asks again a few seconds later', async () => {
    vi.useFakeTimers();
    try {
      vi.resetModules();
      const fresh = await import('./cards');
      const live = vi.mocked((await import('@/lib/wikipedia')).getCardProfiles);
      const query = vi.mocked((await import('@/lib/prisma')).prisma.$queryRaw);
      query.mockReset();
      query.mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));
      const draw = () => fresh.getPackDrawPool({ seed: 'pack-seed', maxCards: 5 });

      const refused = await draw();
      expect(refused.source).toBe('catalogue');
      expect(refused.cards).toEqual([]);
      expect(live).not.toHaveBeenCalled();
      // The requests that come right behind do not each wait for a connection.
      await draw();
      expect(query).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(3_000);
      query.mockResolvedValue([] as never);
      expect((await draw()).source).toBe('database');
    } finally {
      vi.useRealTimers();
    }
  });
});
