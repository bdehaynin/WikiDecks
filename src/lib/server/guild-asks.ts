import 'server-only';

import { giftDayKey } from '@/lib/guilds';
import { prisma } from '@/lib/prisma';

export interface GuildAsks {
  /** How many requests of guildmates this player could fill. */
  count: number;
  /** The newest of them. */
  latest: { title: string; username: string; at: Date };
}

/**
 * The cards guildmates asked for since `since` that this player has to spare, by the same rule as
 * the guild page (`copiesToGive`), except for copies held by a battle. Nobody gets two gifts a day,
 * so those who had theirs are left out.
 */
export async function guildAsks(userId: string, since: Date): Promise<GuildAsks | null> {
  const [row] = await prisma.$queryRaw<
    { count: number; title: string; username: string; at: Date }[]
  >`
    WITH asks AS MATERIALIZED (
      SELECT w."cardId", w."userId", w."updatedAt" AS at
      FROM guild_members me JOIN guild_wishlist w ON w."guildId" = me."guildId"
      WHERE me."userId" = ${userId} AND w."userId" <> ${userId} AND w."updatedAt" > ${since}
        AND NOT EXISTS (
          SELECT 1 FROM guild_gift_receipts r
          WHERE r."userId" = w."userId" AND r.day = ${giftDayKey()}
        )
    ),
    mine AS MATERIALIZED (
      SELECT uc.id, uc."cardId", uc."isFavorite", uc."inAuction" FROM user_cards uc
      WHERE uc."userId" = ${userId} AND uc."cardId" IN (SELECT asks."cardId" FROM asks)
    ),
    fillable AS (
      SELECT * FROM asks
      WHERE (SELECT COUNT(*) FROM mine WHERE mine."cardId" = asks."cardId") >= 2
        AND EXISTS (
          SELECT 1 FROM mine
          WHERE mine."cardId" = asks."cardId" AND NOT mine."isFavorite" AND NOT mine."inAuction"
            AND NOT EXISTS (
              SELECT 1 FROM users u WHERE u.id = ${userId} AND mine.id = ANY(u."showcaseCards")
            )
            AND NOT EXISTS (
              SELECT 1 FROM trade_cards tc JOIN trades t ON t.id = tc."tradeId"
              WHERE tc."userCardId" = mine.id AND t.status = 'PENDING'
            )
        )
    )
    SELECT (SELECT COUNT(*)::int FROM fillable) AS count,
      fillable.at, c."displayTitle" AS title, u.username
    FROM fillable JOIN cards c ON c.id = fillable."cardId" JOIN users u ON u.id = fillable."userId"
    ORDER BY fillable.at DESC, fillable."cardId" LIMIT 1`;
  if (!row) return null;
  const { count, ...latest } = row;
  return { count, latest };
}
