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

interface MatchRow {
  friendId: string;
  haveCount: number;
  haveTitle: string | null;
  wantCount: number;
  wantTitle: string | null;
}

/**
 * Cards that `wisher` wishes for and lacks, and that `owner` could trade away (not a favorite, not
 * at auction), counted per friend. One of the two is the player, the other the friend.
 */
const wishedCards = (wisher: Prisma.Sql, owner: Prisma.Sql) => Prisma.sql`
  SELECT COUNT(*)::int AS count,
    (ARRAY_AGG(c."displayTitle" ORDER BY c.pageviews DESC))[1] AS title
  FROM profile_wishlist w JOIN cards c ON c.id = w."cardId"
  WHERE w."userId" = ${wisher}
    AND EXISTS (
      SELECT 1 FROM user_cards uc WHERE uc."userId" = ${owner} AND uc."cardId" = w."cardId"
        AND NOT uc."isFavorite" AND NOT uc."inAuction"
    )
    AND NOT EXISTS (
      SELECT 1 FROM user_cards uc WHERE uc."userId" = ${wisher} AND uc."cardId" = w."cardId"
    )`;

/**
 * Friends with something to trade: first those who have a wish of the player's and want one of
 * their cards, then the longest lists. Friends with an offer already waiting between them are
 * left out.
 */
export async function tradeMatches(userId: string): Promise<TradeMatch[]> {
  const me = Prisma.sql`${userId}`;
  const friend = Prisma.sql`f.id`;
  const rows = await prisma.$queryRaw<MatchRow[]>`
    SELECT f.id AS "friendId", have.count AS "haveCount", have.title AS "haveTitle",
      want.count AS "wantCount", want.title AS "wantTitle"
    FROM (
      SELECT CASE WHEN "requesterId" = ${userId} THEN "addresseeId" ELSE "requesterId" END AS id
      FROM friendships
      WHERE status = 'ACCEPTED' AND ("requesterId" = ${userId} OR "addresseeId" = ${userId})
    ) f
    CROSS JOIN LATERAL (${wishedCards(me, friend)}) have
    CROSS JOIN LATERAL (${wishedCards(friend, me)}) want
    WHERE have.count + want.count > 0
      AND NOT EXISTS (
        SELECT 1 FROM trades t WHERE t.status = 'PENDING'
          AND ((t."senderId" = ${userId} AND t."receiverId" = f.id)
            OR (t."senderId" = f.id AND t."receiverId" = ${userId}))
      )
    ORDER BY (have.count > 0 AND want.count > 0) DESC, have.count DESC, want.count DESC, f.id
    LIMIT ${MATCHES_SHOWN}`;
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
