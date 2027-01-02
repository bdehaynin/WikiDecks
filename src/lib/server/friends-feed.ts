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

/** How long after its cards a pack's own row is written, at most: same transaction, next query. */
const PACK_ROW_DELAY = Prisma.sql`INTERVAL '3 seconds'`;

/**
 * A copy that came out of a free or daily PRO pack. Those packs leave no purchase, only a
 * `recordPackOpening` row: a copy received then is one of theirs, while one won at
 * auction, traded or crafted has no such row beside it.
 */
const FROM_A_FREE_PACK = Prisma.sql`EXISTS (
  SELECT 1 FROM player_activities a
  WHERE a."userId" = uc."userId" AND a.kind = 'PACK'
    AND a."createdAt" BETWEEN uc."acquiredAt" AND uc."acquiredAt" + ${PACK_ROW_DELAY}
)`;

const IN_THE_FEED = Prisma.sql`c.rarity::text IN (${Prisma.join([...FEED_PULL_RARITIES])})
  AND NOT c."isSensitive"`;

/** The big pulls of free and daily PRO packs, which is most packs. Their feed key names the copy. */
function freePackPulls(people: readonly string[], since: Date) {
  return prisma.$queryRaw<
    Array<{
      id: string;
      userId: string;
      at: Date;
      cardId: string;
      displayTitle: string;
      rarity: string;
    }>
  >(Prisma.sql`
    SELECT uc.id, uc."userId", uc."acquiredAt" AS at, c.id AS "cardId", c."displayTitle",
      c.rarity::text AS rarity
    FROM user_cards uc JOIN cards c ON c.id = uc."cardId"
    WHERE uc."userId" IN (${Prisma.join([...people])}) AND uc."acquiredAt" >= ${since}
      AND ${IN_THE_FEED} AND ${FROM_A_FREE_PACK}
    ORDER BY uc."acquiredAt" DESC LIMIT ${PER_SOURCE}
  `);
}

const DUEL_KEY = 'wikibattle:';

/** Who lost each of these 1v1 wins, by the win's `sourceKey`. */
async function beatenRivals(wins: ReadonlyArray<{ sourceKey: string; userId: string }>) {
  const duels = wins.filter((win) => win.sourceKey.startsWith(DUEL_KEY));
  if (duels.length === 0) return new Map<string, { id: string; username: string }>();
  const player = { select: { id: true, username: true } } as const;
  const battles = await prisma.wikiBattle.findMany({
    where: { id: { in: duels.map((win) => win.sourceKey.slice(DUEL_KEY.length)) } },
    select: { id: true, challengerId: true, challenger: player, opponent: player },
  });
  const byId = new Map(battles.map((battle) => [battle.id, battle]));
  return new Map(
    duels.flatMap((win) => {
      const battle = byId.get(win.sourceKey.slice(DUEL_KEY.length));
      const rival = battle?.challengerId === win.userId ? battle.opponent : battle?.challenger;
      return rival ? [[win.sourceKey, rival] as const] : [];
    }),
  );
}

export interface FeedItem {
  key: string;
  kind: FeedKind;
  userId: string;
  username: string;
  mine: boolean;
  at: string;
  /** "pulled", "beat Mira in a battle", "unlocked". */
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
  const [bought, free, battles, unlocks, users] = await Promise.all([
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
    freePackPulls(people, since),
    prisma.playerActivity.findMany({
      where: {
        userId: { in: people },
        kind: 'BATTLE',
        createdAt: { gte: since },
        // Everyone who took part in a group battle has a row: a few games with friends would
        // fill the list, and the battles won before them would be gone.
        NOT: { sourceKey: { startsWith: 'group:' }, points: { lt: BATTLE_VICTORY_POINTS } },
      },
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
  const rivals = await beatenRivals(battles);
  const rivalName = (battle: { sourceKey: string }) => {
    const rival = rivals.get(battle.sourceKey);
    return rival?.id === userId ? 'you' : rival?.username;
  };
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
    ...bought.map((p) => ({
      ...base('pull', p.id, p.purchase.userId, p.purchase.createdAt),
      verb: 'pulled',
      subject: p.card.displayTitle,
      rarity: p.card.rarity,
      cardId: p.card.id,
    })),
    ...free.map((p) => ({
      ...base('pull', p.id, p.userId, p.at),
      verb: 'pulled',
      subject: p.displayTitle,
      rarity: p.rarity,
      cardId: p.cardId,
    })),
    ...battles.flatMap((b) => {
      const verb = battleLabel(b.sourceKey, b.points, BATTLE_VICTORY_POINTS, rivalName(b));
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
    if (!row) {
      const [copy] = await prisma.$queryRaw<Array<{ ownerId: string; at: Date }>>(Prisma.sql`
        SELECT uc."userId" AS "ownerId", uc."acquiredAt" AS at
        FROM user_cards uc JOIN cards c ON c.id = uc."cardId"
        WHERE uc.id = ${id} AND ${IN_THE_FEED} AND ${FROM_A_FREE_PACK}
      `);
      return copy ?? null;
    }
    if (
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

export interface RecentBravos {
  /** Who sent them, the latest first. */
  names: string[];
  /** What the latest one was for: a card, an achievement or a win. */
  latest: { subject: string | null; kind: FeedKind; at: Date };
}

/** The bravos a player received since `since`, for one line in the bell. */
export async function recentBravos(ownerId: string, since: Date): Promise<RecentBravos | null> {
  const rows = await prisma.$queryRaw<Array<{ username: string; eventKey: string; at: Date }>>`
    SELECT u."username", f."eventKey", f."createdAt" AS "at"
    FROM "feed_cheers" f JOIN "users" u ON u."id" = f."userId"
    WHERE f."ownerId" = ${ownerId} AND f."createdAt" > ${since}
    ORDER BY f."createdAt" DESC LIMIT 50
  `;
  const newest = rows[0];
  const moment = parseFeedEventKey(newest?.eventKey);
  if (!newest || !moment) return null;
  return {
    names: [...new Set(rows.map((row) => row.username))],
    latest: { kind: moment.kind, subject: await subjectOf(moment), at: newest.at },
  };
}

/** The card pulled or the achievement unlocked; null for a win, or when it is gone. */
async function subjectOf({ kind, id }: { kind: FeedKind; id: string }): Promise<string | null> {
  if (kind === 'win') return null;
  if (kind === 'achievement') {
    const row = await prisma.userAchievement.findUnique({
      where: { id },
      select: { achievement: { select: { name: true } } },
    });
    return row?.achievement?.name ?? null;
  }
  const card = { select: { displayTitle: true } } as const;
  const [bought, free] = await Promise.all([
    prisma.packPurchaseCard.findUnique({ where: { id }, select: { card } }),
    prisma.userCard.findUnique({ where: { id }, select: { card } }),
  ]);
  return (bought ?? free)?.card?.displayTitle ?? null;
}
