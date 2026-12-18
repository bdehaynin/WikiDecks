/**
 * lib/server/catalogue-counts.ts
 * ---------------------------------------------------------------------------
 * Card totals without counting the cards table.
 *
 * `pack_draw_counters.nextSlot` is the number of cards of each rarity: the
 * pack-draw triggers keep exactly one dense slot per card. Reading six rows
 * replaces a `COUNT(*)` that scans every card (1.4 s at 300k cards, and the
 * catalogue is headed for millions). A database whose counters were never
 * filled (pushed, not migrated) falls back to the real count.
 */

import { prisma } from '@/lib/prisma';
import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';

export async function catalogueRarityCounts(): Promise<Record<RarityTier, number>> {
  const counts = Object.fromEntries(RARITY_TIERS.map((tier) => [tier, 0])) as Record<
    RarityTier,
    number
  >;
  const counters = await prisma.packDrawCounter.findMany({
    select: { rarity: true, nextSlot: true },
  });
  const known = counters.filter((row) => row.nextSlot > 0);
  if (known.length > 0) {
    for (const row of known) counts[row.rarity as RarityTier] = row.nextSlot;
    return counts;
  }
  const buckets = await prisma.card.groupBy({ by: ['rarity'], _count: { rarity: true } });
  for (const bucket of buckets) {
    counts[bucket.rarity as RarityTier] =
      typeof bucket._count === 'object' ? (bucket._count.rarity ?? 0) : 0;
  }
  return counts;
}

export async function catalogueTotal(): Promise<number> {
  const counts = await catalogueRarityCounts();
  return Object.values(counts).reduce((sum, count) => sum + count, 0);
}
