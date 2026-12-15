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
    themedPackTaxonomyState: { findUnique: vi.fn() },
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
  mockedTaxonomyState.mockResolvedValue({ id: 1, activeVersion: null, activatedAt: null } as never);
  mockedRaw.mockResolvedValue([
    { tgname: 'cards_pack_draw_slots_insert' },
    { tgname: 'cards_pack_draw_slots_update' },
    { tgname: 'cards_pack_draw_slots_delete' },
    { tgname: 'cards_assign_themed_pack_memberships' },
    { tgname: 'cards_collection_topic_stats_insert_delete' },
    { tgname: 'cards_collection_topic_stats_update' },
  ] as never);
}

beforeEach(() => {
  vi.clearAllMocks();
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
    const joined = executed.join('\n');
    expect(joined).toContain('pack_draw_slots');
    expect(joined).toContain('maintain_pack_draw_slots');
    expect(joined).toContain('assign_card_themed_pack_memberships');
    expect(joined).toContain('category_set_stats');
    expect(joined).toContain('is_collection_set_category');
    expect(joined).toContain('maintain_collection_topic_stats');
  });

  it('removes overlapping legacy triggers and rebuilds counters even when new triggers exist', async () => {
    healthyCounts();
    mockedRaw.mockResolvedValue([
      ...[
        'cards_pack_draw_slots_insert',
        'cards_pack_draw_slots_update',
        'cards_pack_draw_slots_delete',
        'cards_assign_themed_pack_memberships',
        'cards_collection_topic_stats_insert_delete',
        'cards_collection_topic_stats_update',
      ].map((tgname) => ({ tgname })),
      { tgname: 'cards_category_set_stats_insert_delete' },
      { tgname: 'cards_category_set_stats_update' },
    ] as never);
    const executed: string[] = [];
    const executeRaw = vi.fn(async (sql: TemplateStringsArray) => {
      executed.push(sql.join('?'));
      return 0;
    });
    mockedTransaction.mockImplementation(async (operation: unknown) =>
      (operation as (tx: unknown) => Promise<unknown>)({
        $executeRaw: executeRaw,
        $executeRawUnsafe: vi.fn(async (sql: string) => {
          executed.push(sql);
          return 0;
        }),
      }),
    );

    await ensureCatalogueDerivedData();

    expect(mockedTransaction).toHaveBeenCalledTimes(1);
    expect(executed.join('\n')).toContain('DROP TRIGGER IF EXISTS cards_category_set_stats_update');
    expect(executed.join('\n')).toContain('TRUNCATE TABLE category_set_stats');
    expect(executed.join('\n')).toContain('SELECT DISTINCT btrim(raw_category)');
  });

  it('ignores cards without categories when probing for missing keys', async () => {
    healthyCounts();
    await ensureCatalogueDerivedData();
    expect(mockedCards).toHaveBeenCalledWith({
      where: { categoryKeys: { isEmpty: true }, NOT: { categories: { isEmpty: true } } },
    });
    expect(mockedTransaction).not.toHaveBeenCalled();
  });

  it('never throws, even with the database down', async () => {
    mockedSlots.mockRejectedValue(new Error('connection refused'));
    await expect(ensureCatalogueDerivedData()).resolves.toBeUndefined();
  });
});
