/**
 * lib/server/catalogue-maintenance.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the pushed-database self-heal: a healthy catalogue costs
 * only probes (no writes), a pushed one gets its slots, keys, stats and
 * triggers backfilled, and a dead database never breaks the caller.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { ensureCatalogueDerivedData } from './catalogue-maintenance';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    packDrawSlot: { count: vi.fn() },
    card: { count: vi.fn() },
    categorySetStat: { count: vi.fn() },
    themedPackTaxonomyState: { findUnique: vi.fn().mockResolvedValue(null) },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  },
}));

const mockedSlots = vi.mocked(prisma.packDrawSlot.count);
const mockedCards = vi.mocked(prisma.card.count);
const mockedStats = vi.mocked(prisma.categorySetStat.count);
const mockedTaxonomyState = vi.mocked(prisma.themedPackTaxonomyState.findUnique);
const mockedRaw = vi.mocked(prisma.$queryRaw);
const mockedTransaction = vi.mocked(prisma.$transaction);

function healthyCounts() {
  mockedSlots.mockResolvedValue(275);
  // card.count serves the catalogue and unkeyed-category probes.
  mockedCards.mockResolvedValueOnce(275).mockResolvedValueOnce(0);
  mockedStats.mockResolvedValue(14);
  mockedRaw.mockResolvedValue([
    { tgname: 'cards_pack_draw_slots_insert' },
    { tgname: 'cards_pack_draw_slots_update' },
    { tgname: 'cards_pack_draw_slots_delete' },
    { tgname: 'cards_normalize_category_keys' },
    { tgname: 'cards_assign_themed_pack_memberships' },
    { tgname: 'cards_collection_topic_stats_insert_delete' },
    { tgname: 'cards_collection_topic_stats_update' },
  ] as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedTaxonomyState.mockResolvedValue(null);
});

describe('ensureCatalogueDerivedData', () => {
  it('writes nothing on a healthy database', async () => {
    healthyCounts();
    await ensureCatalogueDerivedData();
    expect(mockedTransaction).not.toHaveBeenCalled();
  });

  it('backfills slots, keys, stats and routines on a pushed database', async () => {
    mockedSlots.mockResolvedValue(0);
    mockedCards.mockResolvedValueOnce(275).mockResolvedValueOnce(275);
    mockedStats.mockResolvedValue(0);
    mockedRaw.mockResolvedValue([]);
    const executed: string[] = [];
    mockedTransaction.mockImplementation(async (operation: unknown) =>
      (operation as (tx: unknown) => Promise<unknown>)({
        $executeRaw: vi.fn(async () => []),
        $executeRawUnsafe: vi.fn(async (sql: unknown) => {
          executed.push(String(sql));
          return [];
        }),
      }),
    );

    await ensureCatalogueDerivedData();

    expect(mockedTransaction).toHaveBeenCalledTimes(1);
    expect(mockedTransaction).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 15_000,
      timeout: 30_000,
    });
    const joined = executed.join('\n');
    expect(joined).toContain('pack_draw_slots');
    expect(joined).toContain('maintain_pack_draw_slots');
    expect(joined).toContain('assign_card_themed_pack_memberships');
    expect(joined).toContain('category_set_stats');
    expect(joined).toContain('is_collection_set_category');
    expect(joined).toContain('maintain_collection_topic_stats');
  });

  it('never throws, even with the database down', async () => {
    mockedSlots.mockRejectedValue(new Error('connection refused'));
    await expect(ensureCatalogueDerivedData()).resolves.toBeUndefined();
  });
});
