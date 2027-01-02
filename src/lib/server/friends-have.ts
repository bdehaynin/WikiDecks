import 'server-only';

import type { Prisma } from '@/generated/prisma/client';
import type { AvatarCardView } from '@/lib/avatar';
import { toAvatarCardView } from '@/lib/avatar';
import { prisma } from '@/lib/prisma';

import { friendIds } from './friends-feed';
import { friendUserSelect } from './social';

/** A friend with a copy they can trade away, and that copy. */
export interface FriendWithCard {
  userId: string;
  username: string;
  avatar: string | null;
  avatarCard: AvatarCardView | null;
  userCardId: string;
  isShiny: boolean;
}

/** As many names as a card's window has room for. */
const FRIENDS_SHOWN = 4;

/** A copy its owner could trade: not a favorite, not at auction. */
const TRADABLE = { isFavorite: false, inAuction: false } as const;

/** The friends who could trade this card, those seen last on the site first. */
export async function friendsWithCard(userId: string, cardId: string): Promise<FriendWithCard[]> {
  const copies = await prisma.$queryRaw<{ id: string; userId: string; isShiny: boolean }[]>`
    SELECT * FROM (
      SELECT DISTINCT ON (uc."userId") uc.id, uc."userId", uc."isShiny", u."lastSeenAt"
      FROM friendships f
      JOIN user_cards uc ON uc."cardId" = ${cardId} AND uc."userId" =
        CASE WHEN f."requesterId" = ${userId} THEN f."addresseeId" ELSE f."requesterId" END
      JOIN users u ON u.id = uc."userId"
      WHERE f.status = 'ACCEPTED' AND (f."requesterId" = ${userId} OR f."addresseeId" = ${userId})
        AND NOT uc."isFavorite" AND NOT uc."inAuction"
      -- The plain copy before the shiny one: it is the easier one to give away.
      ORDER BY uc."userId", uc."isShiny", uc."acquiredAt" DESC
    ) theirs
    ORDER BY theirs."lastSeenAt" DESC NULLS LAST, theirs."userId"
    LIMIT ${FRIENDS_SHOWN}`;
  if (copies.length === 0) return [];
  const friends = await prisma.user.findMany({
    where: { id: { in: copies.map((copy) => copy.userId) } },
    select: friendUserSelect,
  });
  const byId = new Map(friends.map((friend) => [friend.id, friend]));
  return copies.flatMap((copy) => {
    const friend = byId.get(copy.userId);
    if (!friend) return [];
    return {
      userId: friend.id,
      username: friend.username,
      avatar: friend.avatar,
      avatarCard: toAvatarCardView(friend),
      userCardId: copy.id,
      isShiny: copy.isShiny,
    };
  });
}

/**
 * The friends who wish for a card the player has and could trade away, those seen last on the site
 * first. `userCardId` is the player's own copy to offer.
 */
export async function friendsWantingCard(
  userId: string,
  cardId: string,
): Promise<FriendWithCard[]> {
  const [copy, friends] = await Promise.all([
    prisma.userCard.findFirst({
      where: { userId, cardId, ...TRADABLE },
      orderBy: [{ isShiny: 'asc' }, { acquiredAt: 'desc' }],
      select: { id: true, isShiny: true },
    }),
    friendIds(userId),
  ]);
  if (!copy || friends.length === 0) return [];
  const wishes = await prisma.profileWishlist.findMany({
    where: { cardId, userId: { in: friends }, user: { collection: { none: { cardId } } } },
    orderBy: [{ user: { lastSeenAt: { sort: 'desc', nulls: 'last' } } }, { userId: 'asc' }],
    take: FRIENDS_SHOWN,
    select: { user: { select: friendUserSelect } },
  });
  return wishes.flatMap(({ user }) =>
    user
      ? {
          userId: user.id,
          username: user.username,
          avatar: user.avatar,
          avatarCard: toAvatarCardView(user),
          userCardId: copy.id,
          isShiny: copy.isShiny,
        }
      : [],
  );
}

/** The wishes of a player that a friend could trade them, without those they have by now. */
export async function wishesFriendsHave(userId: string): Promise<Prisma.ProfileWishlistWhereInput> {
  const friends = await friendIds(userId);
  return {
    userId,
    card: { owners: { some: { userId: { in: friends }, ...TRADABLE }, none: { userId } } },
  };
}

export interface FriendsFinds {
  /** How many wished cards friends got. */
  count: number;
  /** The newest of them. */
  latest: { cardId: string; title: string; username: string; at: Date };
}

/** The cards friends got since `since`, after the player wished for them, and could trade. */
export async function friendsFinds(userId: string, since: Date): Promise<FriendsFinds | null> {
  const friends = await friendIds(userId);
  if (friends.length === 0) return null;
  const [row] = await prisma.$queryRaw<
    { count: number; cardId: string; title: string; username: string; at: Date }[]
  >`
    WITH finds AS MATERIALIZED (
      SELECT uc."cardId", uc."userId", uc."acquiredAt" AS at
      FROM profile_wishlist w JOIN user_cards uc ON uc."cardId" = w."cardId"
      WHERE w."userId" = ${userId} AND uc."userId" = ANY(${friends})
        AND uc."acquiredAt" > GREATEST(${since}, w."createdAt")
        AND NOT uc."isFavorite" AND NOT uc."inAuction"
        AND NOT EXISTS (
          SELECT 1 FROM user_cards own WHERE own."userId" = ${userId} AND own."cardId" = w."cardId"
        )
    )
    SELECT (SELECT COUNT(DISTINCT "cardId")::int FROM finds) AS count,
      finds."cardId", finds.at, c."displayTitle" AS title, u.username
    FROM finds JOIN cards c ON c.id = finds."cardId" JOIN users u ON u.id = finds."userId"
    ORDER BY finds.at DESC, finds."cardId" LIMIT 1`;
  if (!row) return null;
  const { count, ...latest } = row;
  return { count, latest };
}
