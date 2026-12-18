/**
 * Database side of the sitemaps (see `lib/sitemap.ts` for the layout).
 */

import { prisma } from '@/lib/prisma';
import type { RarityTier } from '@/lib/scoring';
import type { CardSitemapPart } from '@/lib/sitemap';

/** Cards per rarity, from the six trigger-maintained counters. */
export async function getCardCountsByRarity(): Promise<Partial<Record<RarityTier, number>>> {
  const rows = await prisma.packDrawCounter.findMany({ select: { rarity: true, nextSlot: true } });
  return Object.fromEntries(rows.map((row) => [row.rarity, row.nextSlot]));
}

/**
 * Card ids and last update for one sitemap file. Flagged (adult or very
 * graphic) cards stay out of search, like their card pages (noindex).
 */
export async function getCardSitemapRows(
  part: CardSitemapPart,
): Promise<Array<{ id: string; updatedAt: Date }>> {
  // One join over a primary-key range; measured ~100 ms for 20,000 rows on Neon.
  return prisma.$queryRaw<Array<{ id: string; updatedAt: Date }>>`
    SELECT c."id", c."updatedAt"
    FROM "pack_draw_slots" s
    JOIN "cards" c ON c."id" = s."cardId"
    WHERE s."rarity" = ${part.rarity}::"Rarity"
      AND s."slot" >= ${part.fromSlot}
      AND s."slot" < ${part.toSlot}
      AND NOT c."isSensitive"
    ORDER BY s."slot"
  `;
}
