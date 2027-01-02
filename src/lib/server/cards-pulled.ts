import { Prisma } from '@/generated/prisma/client';
import { STANDARD_BOOSTER_CARD_COUNT } from '@/lib/packs';
import { TIER_LIMITS } from '@/lib/pro';
import { PRO_PACK_KEY } from './guild-activity';

/**
 * SQL for how many cards a player took out of packs between two moments, whatever became of
 * them since. Bought, themed and monthly packs list their cards; free and daily PRO packs
 * leave a `recordPackOpening` row each, kept since December 2026.
 */
export function cardsPulled(userId: Prisma.Sql, from: Prisma.Sql, to: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(
    (SELECT COUNT(*) FROM pack_purchases p
      JOIN pack_purchase_cards c ON c."purchaseId" = p.id
      WHERE p."userId" = ${userId} AND p."createdAt" >= ${from} AND p."createdAt" < ${to})
    + (SELECT COALESCE(SUM(CASE WHEN starts_with(a."sourceKey", ${PRO_PACK_KEY})
        THEN ${TIER_LIMITS.PRO.proDailyPackSize}::int
        ELSE ${STANDARD_BOOSTER_CARD_COUNT}::int END), 0)
      FROM player_activities a
      WHERE a."userId" = ${userId} AND a.kind = 'PACK'
        AND a."createdAt" >= ${from} AND a."createdAt" < ${to})
  )::int`;
}
