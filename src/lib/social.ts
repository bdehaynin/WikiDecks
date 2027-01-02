/**
 * lib/social.ts
 * ---------------------------------------------------------------------------
 * Friendship and direct-message rules: validation, thread grouping and
 * unread accounting.
 *
 * Pure module - no I/O. The routes enforce these rules against the database;
 * this file computes answers from stored state so the tricky bits (who may
 * message whom, which thread is whose, what counts as unread) are
 * unit-testable.
 *
 * ## Friendship model
 *
 * One row per ordered pair, `PENDING` → `ACCEPTED` / `REJECTED`. A reverse
 * pending request auto-accepts (both players evidently want it) instead of
 * piling up a second row. DMs require an ACCEPTED row in either direction.
 */

import { formatCount, formatDayShort, formatNumber } from '@/lib/format';
import { visibleText } from '@/lib/visible-text';

export const FRIEND_STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED'] as const;

export type FriendStatus = (typeof FRIEND_STATUSES)[number];

/** Seen this lately counts as online: an open page marks it every four minutes or so, and one late or lost mark does not show as gone. */
export const ONLINE_WINDOW_MS = 10 * 60 * 1000;

/** DMs stay readable: same ceiling as guild chat, doubled for 1:1 context. */
export const DM_MAX_LENGTH = 1000;

/** What a player and their friend have done together (`server/friend-record.ts`). */
export interface FriendRecord {
  since: string;
  /** One-on-one battles the viewer won against this friend, and lost to them. */
  wins: number;
  losses: number;
  groupBattles: number;
  trades: number;
}

/** The record as short phrases, leaving out what the two have not done yet. */
export function friendRecordPhrases(
  record: FriendRecord,
  friendName: string,
  now = new Date(),
): string[] {
  const { wins, losses, groupBattles, trades } = record;
  return [
    `Friends since ${formatDayShort(record.since, now)}`,
    ...(wins || losses
      ? [`Battles: you ${formatNumber(wins)}, ${friendName} ${formatNumber(losses)}`]
      : []),
    ...(groupBattles ? [formatCount(groupBattles, 'group battle')] : []),
    ...(trades ? [formatCount(trades, 'trade')] : []),
  ];
}

/** A stored friendship row, either direction. */
export interface FriendshipRow {
  id: string;
  requesterId: string;
  addresseeId: string;
  status: string;
}

/** Relationship between two players, from either player's viewpoint. */
export type Relationship =
  | { kind: 'none' }
  | { kind: 'pending_outgoing'; friendshipId: string }
  | { kind: 'pending_incoming'; friendshipId: string }
  | { kind: 'friends'; friendshipId: string }
  | { kind: 'rejected'; friendshipId: string };

/**
 * Classify the relationship between `selfId` and `otherId` from all rows
 * mentioning both (at most two: one per direction).
 */
export function relationshipWith(
  selfId: string,
  otherId: string,
  rows: readonly FriendshipRow[],
): Relationship {
  const mine = rows.find((row) => row.requesterId === selfId && row.addresseeId === otherId);
  const theirs = rows.find((row) => row.requesterId === otherId && row.addresseeId === selfId);

  const accepted = [mine, theirs].find((row) => row?.status === 'ACCEPTED');
  if (accepted) return { kind: 'friends', friendshipId: accepted.id };

  if (mine?.status === 'PENDING') return { kind: 'pending_outgoing', friendshipId: mine.id };
  if (theirs?.status === 'PENDING') return { kind: 'pending_incoming', friendshipId: theirs.id };

  const rejected = mine ?? theirs;
  if (rejected) return { kind: 'rejected', friendshipId: rejected.id };
  return { kind: 'none' };
}

/**
 * What a player is shown of their tie to another. A refused request can be sent
 * again, so it reads as no tie at all.
 */
export function tieShown(
  selfId: string,
  otherId: string,
  rows: readonly FriendshipRow[],
): Exclude<Relationship['kind'], 'rejected'> {
  const { kind } = relationshipWith(selfId, otherId, rows);
  return kind === 'rejected' ? 'none' : kind;
}

/** True when a DM may flow: mutual friendship, nothing less. */
export function canMessage(relationship: Relationship): boolean {
  return relationship.kind === 'friends';
}

export type FriendRequestError =
  | { ok: false; reason: 'SELF' }
  | { ok: false; reason: 'ALREADY_FRIENDS' }
  | { ok: false; reason: 'ALREADY_PENDING' };

/**
 * Decide a new friend request against the current relationship.
 *
 * Reverse-pending is handled by the route (auto-accept), so reaching here
 * with one means accepting - this function only guards the invalid cases.
 */
export function validateFriendRequest(
  selfId: string,
  otherId: string,
  relationship: Relationship,
): { ok: true } | FriendRequestError {
  if (selfId === otherId) return { ok: false, reason: 'SELF' };
  if (relationship.kind === 'friends') return { ok: false, reason: 'ALREADY_FRIENDS' };
  if (relationship.kind === 'pending_outgoing') return { ok: false, reason: 'ALREADY_PENDING' };
  return { ok: true };
}

/** One stored direct message. */
export interface DirectMessageRow {
  id: string;
  senderId: string;
  receiverId: string;
  content: string;
  createdAt: Date | string;
  readAt: Date | string | null;
}

/** One conversation thread from `selfId`'s viewpoint. */
export interface ConversationThread {
  otherId: string;
  lastMessage: DirectMessageRow;
  unread: number;
}

/**
 * Group messages into per-partner threads, newest thread first.
 *
 * `unread` counts messages *to* self with no `readAt`. Threads are ordered
 * by their latest message, so the most alive conversation tops the list.
 */
export function groupConversations(
  selfId: string,
  messages: readonly DirectMessageRow[],
): ConversationThread[] {
  const threads = new Map<string, { lastMessage: DirectMessageRow; unread: number }>();
  const stamp = (value: Date | string) =>
    value instanceof Date ? value.getTime() : new Date(value).getTime();

  const ordered = [...messages].sort((a, b) => stamp(a.createdAt) - stamp(b.createdAt));
  for (const message of ordered) {
    const otherId = message.senderId === selfId ? message.receiverId : message.senderId;
    const thread = threads.get(otherId) ?? { lastMessage: message, unread: 0 };
    thread.lastMessage = message;
    if (message.receiverId === selfId && message.readAt === null) thread.unread += 1;
    threads.set(otherId, thread);
  }

  return [...threads.entries()]
    .map(([otherId, thread]) => ({ otherId, ...thread }))
    .sort((a, b) => stamp(b.lastMessage.createdAt) - stamp(a.lastMessage.createdAt));
}

export type DmValidationError =
  { ok: false; reason: 'CONTENT_REQUIRED' } | { ok: false; reason: 'CONTENT_TOO_LONG' };

/** Parse message content: trimmed, 1-1000 chars. */
export function parseDmContent(body: {
  content?: unknown;
}): { ok: true; content: string } | DmValidationError {
  const content = typeof body.content === 'string' ? visibleText(body.content) : '';
  if (!content) return { ok: false, reason: 'CONTENT_REQUIRED' };
  if (content.length > DM_MAX_LENGTH) return { ok: false, reason: 'CONTENT_TOO_LONG' };
  return { ok: true, content };
}

/** Nobody answers a request this fast: the friendship was made by the sender's own link. */
const MADE_AT_ONCE_MS = 1000;
const JUST_JOINED_MS = 15 * 60 * 1000;

/** What the sender of a friend request or an invite link reads once `friend` said yes. */
export function friendAcceptedTitle(
  friend: { username: string; createdAt: Date },
  friendship: { createdAt: Date; updatedAt: Date },
): string {
  if (friendship.updatedAt.getTime() - friendship.createdAt.getTime() >= MADE_AT_ONCE_MS) {
    return `${friend.username} accepted your friend request`;
  }
  return friendship.createdAt.getTime() - friend.createdAt.getTime() < JUST_JOINED_MS
    ? `${friend.username} joined WikiDecks with your invite`
    : `${friend.username} accepted your invite`;
}

/** "Ann", "Ann and Ben", "Ann and 3 others". */
export function namesInShort([first = '', second, ...rest]: string[]): string {
  if (!second) return first;
  return rest.length === 0 ? `${first} and ${second}` : `${first} and ${rest.length + 1} others`;
}
