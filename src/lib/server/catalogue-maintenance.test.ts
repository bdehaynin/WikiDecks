/**
 * lib/server/catalogue-maintenance.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the pushed-database self-heal: a healthy catalogue costs
 * only probes (no writes), a pushed one gets its slots, keys, stats and
 * triggers backfilled, and a dead database never breaks the caller.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { ensureCatalogueDerivedData, forgetCatalogueHealth } from './catalogue-maintenance';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    packDrawSlot: { findFirst: vi.fn() },
    card: { findFirst: vi.fn() },
    categorySetStat: { findFirst: vi.fn() },
    themedPackTaxonomyState: { findUnique: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  },
}));

const mockedSlots = vi.mocked(prisma.packDrawSlot.findFirst);
const mockedCards = vi.mocked(prisma.card.findFirst);
const mockedStats = vi.mocked(prisma.categorySetStat.findFirst);
const row = { id: 'card' } as never;
const mockedTaxonomyState = vi.mocked(prisma.themedPackTaxonomyState.findUnique);
const mockedRaw = vi.mocked(prisma.$queryRaw);
const mockedTransaction = vi.mocked(prisma.$transaction);

/** What the two raw probes find: the triggers on `cards`, and cards without keys. */
function rawProbes(tgnames: string[], unkeyed: Array<{ id: string }> = []) {
  mockedRaw.mockImplementation(((sql: TemplateStringsArray) =>
    Promise.resolve(
      sql.join('?').includes('pg_trigger') ? tgnames.map((tgname) => ({ tgname })) : unkeyed,
    )) as never);
}

const TRIGGERS = [
  'cards_pack_draw_slots_insert',
  'cards_pack_draw_slots_update',
  'cards_pack_draw_slots_delete',
  'cards_assign_themed_pack_memberships',
  'cards_collection_topic_stats_insert_delete',
  'cards_collection_topic_stats_update',
];

function healthyCounts() {
  mockedSlots.mockResolvedValue(row);
  mockedCards.mockResolvedValue(row);
  mockedStats.mockResolvedValue(row);
  mockedTaxonomyState.mockResolvedValue({ id: 1, activeVersion: null, activatedAt: null } as never);
  rawProbes(TRIGGERS);
}

beforeEach(() => {
  vi.clearAllMocks();
  forgetCatalogueHealth();
});

describe('ensureCatalogueDerivedData', () => {
  it('writes nothing on a healthy database', async () => {
    healthyCounts();
    await ensureCatalogueDerivedData();
    expect(mockedTransaction).not.toHaveBeenCalled();
  });

  it('backfills slots, keys, stats and routines on a pushed database', async () => {
    mockedSlots.mockResolvedValue(null);
    mockedCards.mockResolvedValue(row);
    mockedStats.mockResolvedValue(null);
    rawProbes([], [{ id: 'card' }]);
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
    rawProbes([
      ...TRIGGERS,
      'cards_category_set_stats_insert_delete',
      'cards_category_set_stats_update',
    ]);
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
    const probe = mockedRaw.mock.calls.map(([sql]) => (sql as TemplateStringsArray).join('?'));
    expect(probe.join('\n')).toContain('cardinality(categories) > 0');
    expect(mockedTransaction).not.toHaveBeenCalled();
  });

  it('trusts a healthy probe for a while instead of probing on every pack', async () => {
    healthyCounts();
    await ensureCatalogueDerivedData();
    await ensureCatalogueDerivedData();
    expect(mockedSlots).toHaveBeenCalledTimes(1);
  });

  it('checks once for packs opened together', async () => {
    healthyCounts();
    await Promise.all([ensureCatalogueDerivedData(), ensureCatalogueDerivedData()]);
    expect(mockedSlots).toHaveBeenCalledTimes(1);
  });

  it('repairs keys in one bounded batch, never the whole table', async () => {
    healthyCounts();
    rawProbes(TRIGGERS, [{ id: 'card' }]);
    const executed: string[] = [];
    mockedTransaction.mockImplementation(async (operation: unknown) =>
      (operation as (tx: unknown) => Promise<unknown>)({
        $executeRaw: vi.fn(async (sql: TemplateStringsArray) => {
          executed.push(sql.join('?'));
          return 1;
        }),
        $executeRawUnsafe: vi.fn(async () => 0),
      }),
    );
    await ensureCatalogueDerivedData();
    const rewrite = executed.find((sql) => sql.includes('SET "categories" = "categories"'));
    expect(rewrite).toContain('LIMIT');
  });

  it('never throws, even with the database down', async () => {
    mockedSlots.mockRejectedValue(new Error('connection refused'));
    await expect(ensureCatalogueDerivedData()).resolves.toBeUndefined();
  });
});
