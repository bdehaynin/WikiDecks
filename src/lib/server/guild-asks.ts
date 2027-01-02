import 'server-only';

import { giftDayKey } from '@/lib/guilds';
import { prisma } from '@/lib/prisma';
import { battleLockedCopies } from './battle-copy-lock';

export interface GuildAsks {
  /** How many requests of guildmates this player could fill. */
  count: number;
  /** The newest of them. */
  latest: { title: string; username: string; at: Date };
}

/**
 * The cards guildmates asked for since `since` that this player has to spare, by the same rule as
 * the guild page (`copiesToGive`). Nobody gets two gifts a day, so those who had theirs are left out.
 */
export async function guildAsks(userId: string, since: Date): Promise<GuildAsks | null> {
  const asks = await prisma.$queryRaw<
    { title: string; username: string; at: Date; copyIds: string[] }[]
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
    free AS (
      SELECT mine.id, mine."cardId" FROM mine
      WHERE NOT mine."isFavorite" AND NOT mine."inAuction"
        AND (SELECT COUNT(*) FROM mine held WHERE held."cardId" = mine."cardId") >= 2
        AND NOT EXISTS (
          SELECT 1 FROM users u WHERE u.id = ${userId} AND mine.id = ANY(u."showcaseCards")
        )
        AND NOT EXISTS (
          SELECT 1 FROM trade_cards tc JOIN trades t ON t.id = tc."tradeId"
          WHERE tc."userCardId" = mine.id AND t.status = 'PENDING'
        )
    )
    SELECT asks.at, c."displayTitle" AS title, u.username,
      ARRAY(SELECT free.id FROM free WHERE free."cardId" = asks."cardId") AS "copyIds"
    FROM asks JOIN cards c ON c.id = asks."cardId" JOIN users u ON u.id = asks."userId"
    WHERE asks."cardId" IN (SELECT free."cardId" FROM free)
    ORDER BY asks.at DESC, asks."cardId"`;
  if (asks.length === 0) return null;
  const fighting = await battleLockedCopies(
    prisma,
    asks.flatMap((ask) => ask.copyIds),
  );
  const fillable = asks.filter((ask) => ask.copyIds.some((id) => !fighting.has(id)));
  const [latest] = fillable;
  if (!latest) return null;
  const { title, username, at } = latest;
  return { count: fillable.length, latest: { title, username, at } };
}
