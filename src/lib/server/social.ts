/**
 * lib/server/social.ts
 * ---------------------------------------------------------------------------
 * Shared friendship lookups for the social routes.
 *
 * One row per ordered pair at most (the reverse pair is auto-accepted
 * application-side instead of stored), so "both directions" is at most two
 * rows and every check below is a single indexed query.
 */

import 'server-only';

import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import type { AvatarCardView } from '@/lib/avatar';
import { isSuspended } from '@/lib/moderation';
import { ONLINE_WINDOW_MS } from '@/lib/social';
import { blockBetween, UNBLOCK_FIRST_MESSAGE } from './blocks';
import { withRelated } from './with-related';
import { avatarCardSelect, toAvatarCardView } from '../avatar';

/** Every friendship row mentioning both players, either direction. */
export async function relationshipRows(selfId: string, otherId: string) {
  return prisma.friendship.findMany({
    where: {
      OR: [
        { requesterId: selfId, addresseeId: otherId },
        { requesterId: otherId, addresseeId: selfId },
      ],
    },
  });
}

/** True when an ACCEPTED row links the two players in either direction. */
export async function areFriends(selfId: string, otherId: string): Promise<boolean> {
  if (selfId === otherId) return false;
  const row = await prisma.friendship.findFirst({
    where: {
      status: 'ACCEPTED',
      OR: [
        { requesterId: selfId, addresseeId: otherId },
        { requesterId: otherId, addresseeId: selfId },
      ],
    },
    select: { id: true },
  });
  return row !== null;
}

export type ContactKind = 'message' | 'challenge';

export type ContactCheck = { ok: true } | { ok: false; status: 403 | 404; message: string };

type Db = Prisma.TransactionClient | typeof prisma;

/** What decides whether one player may reach another. */
async function contactFacts(senderId: string, receiverId: string, db: Db) {
  const receiver = await db.user.findUnique({
    where: { id: receiverId },
    select: {
      isBot: true,
      isHouse: true,
      allowStrangerMessages: true,
      allowStrangerChallenges: true,
      suspendedAt: true,
      suspendedUntil: true,
    },
  });
  if (!receiver) return { receiver, block: null, friends: false };
  const block = await blockBetween(senderId, receiverId, db);
  const friendship = await db.friendship.findFirst({
    where: {
      status: 'ACCEPTED',
      OR: [
        { requesterId: senderId, addresseeId: receiverId },
        { requesterId: receiverId, addresseeId: senderId },
      ],
    },
    select: { id: true },
  });
  return { receiver, block, friends: friendship !== null };
}

async function contactAnswer(
  senderId: string,
  receiverId: string,
  kind: ContactKind,
  { receiver, block, friends }: Awaited<ReturnType<typeof contactFacts>>,
  db: Db,
): Promise<ContactCheck> {
  if (!receiver) return { ok: false, status: 404, message: 'Player not found.' };
  if (block === 'mine') return { ok: false, status: 403, message: UNBLOCK_FIRST_MESSAGE };
  // Nobody would answer. Why is between them and us.
  if (isSuspended(receiver)) {
    return { ok: false, status: 403, message: 'This player is not available right now.' };
  }
  // Players run by the game take any battle challenge, but no messages.
  if (receiver.isBot && kind !== 'message') return { ok: true };
  // A block reads like a player who can't be reached: it is never announced.
  if (receiver.isBot || receiver.isHouse || block) {
    return {
      ok: false,
      status: 403,
      message:
        kind === 'message'
          ? 'This player does not take direct messages.'
          : 'This player cannot be challenged directly.',
    };
  }
  if (friends) return { ok: true };
  if (kind === 'message') {
    if (receiver.allowStrangerMessages) return { ok: true };
    const wroteFirst = await db.directMessage.findFirst({
      where: { senderId: receiverId, receiverId: senderId },
      select: { id: true },
    });
    if (wroteFirst) return { ok: true };
    return {
      ok: false,
      status: 403,
      message: 'This player only takes messages from friends. Send a friend request first.',
    };
  }
  if (receiver.allowStrangerChallenges) return { ok: true };
  return {
    ok: false,
    status: 403,
    message: 'This player only takes challenges from friends. Send a friend request first.',
  };
}

/**
 * Whether `senderId` may send `receiverId` a direct message or a battle
 * challenge. Friends always can. Anyone else can unless the receiver turned
 * off contact from non-friends in Settings; for messages, a player can always
 * reply to someone who already wrote to them. Game-run accounts (bots, house)
 * never take messages or challenges this way, and a block on either side stops
 * both players.
 */
export async function contactAllowed(
  senderId: string,
  receiverId: string,
  kind: ContactKind,
  db: Db = prisma,
): Promise<ContactCheck> {
  const facts = await contactFacts(senderId, receiverId, db);
  return contactAnswer(senderId, receiverId, kind, facts, db);
}

/** Both answers at once, whether `senderId` blocked the other, and whether they can trade. */
export async function contactWith(senderId: string, receiverId: string) {
  const facts = await contactFacts(senderId, receiverId, prisma);
  const message = await contactAnswer(senderId, receiverId, 'message', facts, prisma);
  return {
    blocked: facts.block === 'mine',
    trade: facts.friends && message.ok,
    message,
    challenge: await contactAnswer(senderId, receiverId, 'challenge', facts, prisma),
  };
}

export interface FriendView {
  friendshipId: string;
  userId: string;
  username: string;
  avatar: string | null;
  avatarCard: AvatarCardView | null;
  lastSeenAt: string | null;
  online: boolean;
}

export const FRIEND_LIST_PAGE_SIZE = 50;

export interface FriendPage {
  friends: FriendView[];
  nextCursor: string | null;
}

/** The user columns every friendship payload carries (legacy + card photo). */
export const friendUserSelect = {
  id: true,
  username: true,
  avatar: true,
  avatarCardId: true,
  avatarFocalX: true,
  avatarFocalY: true,
  avatarFrame: true,
  avatarCard: { select: avatarCardSelect },
  lastSeenAt: true,
} as const;

/** One bounded page of accepted friends, most recently updated first. */
export async function friendsOf(userId: string, cursor?: string | null): Promise<FriendPage> {
  const rows = await prisma.friendship.findMany({
    where: {
      status: 'ACCEPTED',
      OR: [{ requesterId: userId }, { addresseeId: userId }],
    },
    include: {
      requester: { select: friendUserSelect },
      addressee: { select: friendUserSelect },
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    take: FRIEND_LIST_PAGE_SIZE + 1,
  });

  const now = Date.now();
  const pageRows = rows.slice(0, FRIEND_LIST_PAGE_SIZE);
  return {
    // Who is here now first, then who was here last.
    friends: withRelated(pageRows, 'requester', 'addressee')
      .map((row) => {
        const other = row.requesterId === userId ? row.addressee : row.requester;
        const seenAt = other.lastSeenAt?.getTime() ?? 0;
        return {
          friendshipId: row.id,
          userId: other.id,
          username: other.username,
          avatar: other.avatar,
          avatarCard: toAvatarCardView(other),
          lastSeenAt: other.lastSeenAt?.toISOString() ?? null,
          online: now - seenAt < ONLINE_WINDOW_MS,
        };
      })
      .sort((a, b) => (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? '')),
    nextCursor: rows.length > FRIEND_LIST_PAGE_SIZE ? (pageRows.at(-1)?.id ?? null) : null,
  };
}
