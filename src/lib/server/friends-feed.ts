import 'server-only';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { BATTLE_VICTORY_POINTS } from '@/lib/guilds';
import {
  FEED_LIMIT,
  FEED_PULL_RARITIES,
  FEED_WINDOW_MS,
  battleLabel,
  feedEventKey,
  parseFeedEventKey,
  type FeedKind,
} from '@/lib/friends-feed';

const MAX_FRIENDS = 500;
const PER_SOURCE = 40;

/** Accepted friends' ids, newest friendships first (capped). Also used by the leaderboard. */
export async function friendIds(userId: string): Promise<string[]> {
  const rows = await prisma.friendship.findMany({
    where: { status: 'ACCEPTED', OR: [{ requesterId: userId }, { addresseeId: userId }] },
    select: { requesterId: true, addresseeId: true },
    orderBy: { updatedAt: 'desc' },
    take: MAX_FRIENDS,
  });
  return rows.map((row) => (row.requesterId === userId ? row.addresseeId : row.requesterId));
}

export interface FeedItem {
  key: string;
  kind: FeedKind;
  userId: string;
  username: string;
  mine: boolean;
  at: string;
  /** "pulled", "won a 1v1 battle", "unlocked". */
  verb: string;
  /** Card title or achievement name; none for a win. */
  subject: string | null;
  rarity: string | null;
  cardId: string | null;
  cheers: number;
  cheered: boolean;
}

/**
 * This week's moments of the player and their friends, newest first. Cards
 * flagged sensitive never appear, so the feed needs no blur of its own.
 */
export async function friendsFeed(userId: string, now = Date.now()): Promise<FeedItem[]> {
  const friends = await friendIds(userId);
  const people = [userId, ...friends];
  const since = new Date(now - FEED_WINDOW_MS);
  const [pulls, battles, unlocks, users] = await Promise.all([
    prisma.packPurchaseCard.findMany({
      where: {
        purchase: { userId: { in: people }, createdAt: { gte: since } },
        card: { rarity: { in: [...FEED_PULL_RARITIES] }, isSensitive: false },
      },
      orderBy: { purchase: { createdAt: 'desc' } },
      take: PER_SOURCE,
      select: {
        id: true,
        card: { select: { id: true, displayTitle: true, rarity: true } },
        purchase: { select: { userId: true, createdAt: true } },
      },
    }),
    prisma.playerActivity.findMany({
      where: { userId: { in: people }, kind: 'BATTLE', createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      take: PER_SOURCE,
      select: { id: true, userId: true, sourceKey: true, points: true, createdAt: true },
    }),
    prisma.userAchievement.findMany({
      where: { userId: { in: people }, unlockedAt: { gte: since } },
      orderBy: { unlockedAt: 'desc' },
      take: PER_SOURCE,
      select: { id: true, userId: true, unlockedAt: true, achievement: { select: { name: true } } },
    }),
    prisma.user.findMany({ where: { id: { in: people } }, select: { id: true, username: true } }),
  ]);
  const name = new Map(users.map((u) => [u.id, u.username]));
  const base = (kind: FeedKind, id: string, owner: string, at: Date) => ({
    key: feedEventKey(kind, id),
    kind,
    userId: owner,
    username: name.get(owner) ?? 'Player',
    mine: owner === userId,
    at: at.toISOString(),
    cheers: 0,
    cheered: false,
  });
  const items: FeedItem[] = [
    ...pulls.map((p) => ({
      ...base('pull', p.id, p.purchase.userId, p.purchase.createdAt),
      verb: 'pulled',
      subject: p.card.displayTitle,
      rarity: p.card.rarity,
      cardId: p.card.id,
    })),
    ...battles.flatMap((b) => {
      const verb = battleLabel(b.sourceKey, b.points, BATTLE_VICTORY_POINTS);
      return verb
        ? [
            {
              ...base('win', b.id, b.userId, b.createdAt),
              verb,
              subject: null,
              rarity: null,
              cardId: null,
            },
          ]
        : [];
    }),
    ...unlocks.map((u) => ({
      ...base('achievement', u.id, u.userId, u.unlockedAt),
      verb: 'unlocked',
      subject: u.achievement.name,
      rarity: null,
      cardId: null,
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, FEED_LIMIT);
  if (!items.length) return items;
  const keys = items.map((item) => item.key);
  const [counts, mine] = await Promise.all([
    prisma.feedCheer.groupBy({ by: ['eventKey'], where: { eventKey: { in: keys } }, _count: true }),
    prisma.feedCheer.findMany({
      where: { userId, eventKey: { in: keys } },
      select: { eventKey: true },
    }),
  ]);
  const countOf = new Map(counts.map((c) => [c.eventKey, c._count]));
  const cheeredKeys = new Set(mine.map((m) => m.eventKey));
  return items.map((item) => ({
    ...item,
    cheers: countOf.get(item.key) ?? 0,
    cheered: cheeredKeys.has(item.key),
  }));
}

export class FeedCheerError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

/** Who a moment belongs to and when it happened, read from its own table. */
async function momentOf(kind: FeedKind, id: string) {
  if (kind === 'pull') {
    const row = await prisma.packPurchaseCard.findUnique({
      where: { id },
      select: {
        card: { select: { rarity: true, isSensitive: true } },
        purchase: { select: { userId: true, createdAt: true } },
      },
    });
    if (
      !row ||
      row.card.isSensitive ||
      !(FEED_PULL_RARITIES as readonly string[]).includes(row.card.rarity)
    )
      return null;
    return { ownerId: row.purchase.userId, at: row.purchase.createdAt };
  }
  if (kind === 'win') {
    const row = await prisma.playerActivity.findUnique({
      where: { id },
      select: { userId: true, kind: true, createdAt: true },
    });
    return row?.kind === 'BATTLE' ? { ownerId: row.userId, at: row.createdAt } : null;
  }
  const row = await prisma.userAchievement.findUnique({
    where: { id },
    select: { userId: true, unlockedAt: true },
  });
  return row ? { ownerId: row.userId, at: row.unlockedAt } : null;
}

/** One "Bravo" on a friend's moment from this week. A second tap changes nothing. */
export async function cheerFeedEvent(userId: string, eventKey: unknown, now = Date.now()) {
  const parsed = parseFeedEventKey(eventKey);
  if (!parsed) throw new FeedCheerError('This is no longer in the feed.', 400);
  const moment = await momentOf(parsed.kind, parsed.id);
  if (!moment || moment.at.getTime() < now - FEED_WINDOW_MS)
    throw new FeedCheerError('This is no longer in the feed.', 404);
  if (moment.ownerId === userId)
    throw new FeedCheerError('You can only say bravo to friends.', 400);
  const friendship = await prisma.friendship.findFirst({
    where: {
      status: 'ACCEPTED',
      OR: [
        { requesterId: userId, addresseeId: moment.ownerId },
        { requesterId: moment.ownerId, addresseeId: userId },
      ],
    },
    select: { id: true },
  });
  if (!friendship) throw new FeedCheerError('You can only say bravo to friends.', 403);
  const key = feedEventKey(parsed.kind, parsed.id);
  try {
    await prisma.feedCheer.create({ data: { userId, ownerId: moment.ownerId, eventKey: key } });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'))
      throw error;
  }
  const cheers = await prisma.feedCheer.count({ where: { eventKey: key } });
  return { eventKey: key, cheers, cheered: true };
}
