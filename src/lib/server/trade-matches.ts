import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import type { AvatarCardView } from '@/lib/avatar';
import { toAvatarCardView } from '@/lib/avatar';
import { prisma } from '@/lib/prisma';

import { friendUserSelect } from './social';

/** Cards one side has and the other wishes for; the best known one by name. */
export interface WishedCards {
  count: number;
  title: string;
}

/** A friend a trade would suit, and the wishes it could grant. */
export interface TradeMatch {
  userId: string;
  username: string;
  avatar: string | null;
  avatarCard: AvatarCardView | null;
  /** Their cards on the player's wishlist. */
  theyHave: WishedCards | null;
  /** The player's cards on their wishlist. */
  theyWant: WishedCards | null;
}

/** As many friends as fit under the offers. */
const MATCHES_SHOWN = 5;

/** Friends looked at, those seen last on the site first. */
const FRIENDS_READ = 100;

interface MatchRow {
  friendId: string;
  haveCount: number;
  haveTitle: string | null;
  wantCount: number;
  wantTitle: string | null;
}

/** The best known card of one list, read only for the friends shown. */
const bestTitle = (list: Prisma.Sql) => Prisma.sql`(
  SELECT c."displayTitle" FROM ${list} l JOIN cards c ON c.id = l."cardId"
  WHERE l."friendId" = s.id ORDER BY c.pageviews DESC, c.id LIMIT 1
)`;

/**
 * Friends with something to trade: first those who have a wish of the player's and want one of
 * their cards, then the longest lists. Favorites, copies at auction and cards the wisher has by
 * now do not count. Friends with an offer already waiting between them are left out.
 */
export async function tradeMatches(userId: string): Promise<TradeMatch[]> {
  const rows = await prisma.$queryRaw<MatchRow[]>`
    WITH friends AS MATERIALIZED (
      SELECT u.id
      FROM friendships f JOIN users u ON u.id =
        CASE WHEN f."requesterId" = ${userId} THEN f."addresseeId" ELSE f."requesterId" END
      WHERE f.status = 'ACCEPTED' AND (f."requesterId" = ${userId} OR f."addresseeId" = ${userId})
        AND NOT EXISTS (
          SELECT 1 FROM trades t WHERE t.status = 'PENDING'
            AND ((t."senderId" = ${userId} AND t."receiverId" = u.id)
              OR (t."senderId" = u.id AND t."receiverId" = ${userId}))
        )
      ORDER BY u."lastSeenAt" DESC NULLS LAST, u.id
      LIMIT ${FRIENDS_READ}
    ),
    mine AS MATERIALIZED (
      SELECT uc."cardId", BOOL_OR(NOT uc."isFavorite" AND NOT uc."inAuction") AS tradable
      FROM user_cards uc WHERE uc."userId" = ${userId} GROUP BY uc."cardId"
    ),
    have AS MATERIALIZED (
      SELECT DISTINCT uc."userId" AS "friendId", uc."cardId"
      FROM friends JOIN user_cards uc ON uc."userId" = friends.id
      WHERE NOT uc."isFavorite" AND NOT uc."inAuction"
        AND uc."cardId" IN (
          SELECT w."cardId" FROM profile_wishlist w
          WHERE w."userId" = ${userId} AND w."cardId" IS NOT NULL
        )
        AND NOT EXISTS (SELECT 1 FROM mine WHERE mine."cardId" = uc."cardId")
    ),
    want AS MATERIALIZED (
      SELECT w."userId" AS "friendId", w."cardId"
      FROM friends JOIN profile_wishlist w ON w."userId" = friends.id
      JOIN mine ON mine."cardId" = w."cardId" AND mine.tradable
      WHERE NOT EXISTS (
        SELECT 1 FROM user_cards uc WHERE uc."userId" = w."userId" AND uc."cardId" = w."cardId"
      )
    ),
    shown AS MATERIALIZED (
      SELECT friends.id, COALESCE(h.count, 0) AS have, COALESCE(g.count, 0) AS want
      FROM friends
      LEFT JOIN (SELECT "friendId", COUNT(*)::int AS count FROM have GROUP BY 1) h
        ON h."friendId" = friends.id
      LEFT JOIN (SELECT "friendId", COUNT(*)::int AS count FROM want GROUP BY 1) g
        ON g."friendId" = friends.id
      WHERE h.count > 0 OR g.count > 0
      ORDER BY (h.count > 0 AND g.count > 0) DESC NULLS LAST, 2 DESC, 3 DESC, friends.id
      LIMIT ${MATCHES_SHOWN}
    )
    SELECT s.id AS "friendId", s.have AS "haveCount", s.want AS "wantCount",
      ${bestTitle(Prisma.sql`have`)} AS "haveTitle", ${bestTitle(Prisma.sql`want`)} AS "wantTitle"
    FROM shown s
    ORDER BY (s.have > 0 AND s.want > 0) DESC, s.have DESC, s.want DESC, s.id`;
  if (rows.length === 0) return [];
  const users = await prisma.user.findMany({
    where: { id: { in: rows.map((row) => row.friendId) } },
    select: friendUserSelect,
  });
  const byId = new Map(users.map((user) => [user.id, user]));
  return rows.flatMap((row) => {
    const user = byId.get(row.friendId);
    if (!user) return [];
    return {
      userId: user.id,
      username: user.username,
      avatar: user.avatar,
      avatarCard: toAvatarCardView(user),
      theyHave: row.haveTitle ? { count: row.haveCount, title: row.haveTitle } : null,
      theyWant: row.wantTitle ? { count: row.wantCount, title: row.wantTitle } : null,
    };
  });
}
