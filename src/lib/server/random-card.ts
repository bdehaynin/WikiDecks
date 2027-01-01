/** lib/server/random-card.ts - the card of "Surprise me" in the Catalog. */

import 'server-only';

import type { DisplayCard } from '@/lib/card-types';
import { prisma } from '@/lib/prisma';
import { surpriseRarity } from '@/lib/random-card';
import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { getCardsByIds } from '@/lib/server/cards';

/** Cards drawn each time: the first one with a picture is shown. */
const DRAWN = 4;

/**
 * Any card of the rarity, each as likely as the others: slots count every card
 * of a rarity without gaps, so this stays fast among millions.
 */
async function drawCard(rarity: RarityTier): Promise<string | null> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH drawn AS MATERIALIZED (
      SELECT floor(random() * counter."nextSlot")::integer AS slot
      FROM "pack_draw_counters" counter, generate_series(1, ${DRAWN}::integer)
      WHERE counter.rarity = ${rarity}::"Rarity"
    )
    SELECT card.id
    FROM drawn
    JOIN "pack_draw_slots" place
      ON place.rarity = ${rarity}::"Rarity" AND place.slot = drawn.slot
    JOIN cards card ON card.id = place."cardId"
    ORDER BY (card."imageUrl" IS NULL AND card."customImageUrl" IS NULL)
    LIMIT 1
  `;
  return rows[0]?.id ?? null;
}

/** A random card that exists already; null only when the catalog is empty. */
export async function getRandomCard(roll = Math.random()): Promise<DisplayCard | null> {
  const first = surpriseRarity(roll);
  for (const rarity of [first, ...RARITY_TIERS.filter((tier) => tier !== first)]) {
    const id = await drawCard(rarity);
    if (id) return (await getCardsByIds([id]))[0] ?? null;
  }
  return null;
}
