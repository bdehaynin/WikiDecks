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

/** The wishes of a player that a friend could trade them, without those they have by now. */
export async function wishesFriendsHave(userId: string): Promise<Prisma.ProfileWishlistWhereInput> {
  const friends = await friendIds(userId);
  return {
    userId,
    card: { owners: { some: { userId: { in: friends }, ...TRADABLE }, none: { userId } } },
  };
}
