/**
 * lib/server/battle-ladder.ts
 * ---------------------------------------------------------------------------
 * Persistence for the ranked Wiki Battle ladder (rules in
 * `lib/battle-rating.ts`). Ratings are applied inside the transaction that
 * completes a battle, under that battle's row lock, so each battle is rated
 * exactly once.
 */

import 'server-only';

import type { Prisma } from '@/generated/prisma/client';
import { avatarCardSelect, toAvatarCardView, type AvatarCardView } from '@/lib/avatar';
import {
  LADDER_SIZE,
  RATED_GAMES_PER_PAIR,
  battleScores,
  previousSeason,
  ratingDelta,
  seasonBounds,
  seasonKey,
  seasonLabel,
  seasonStartRating,
  type BattleRatingResult,
} from '@/lib/battle-rating';
import { prisma } from '@/lib/prisma';
import { withRelated } from '@/lib/server/with-related';

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, 'battleRating'>;

/** The player's row for a season, created at their soft-reset rating. */
async function seasonRow(tx: Tx, userId: string, season: string) {
  const existing = await tx.battleRating.findUnique({
    where: { userId_season: { userId, season } },
  });
  if (existing) return existing;
  const start = seasonStartRating(await lastRating(tx, userId, season));
  return tx.battleRating.create({ data: { userId, season, rating: start, peak: start } });
}

async function lastRating(db: Db, userId: string, before: string): Promise<number | null> {
  const last = await db.battleRating.findFirst({
    where: { userId, season: { lt: before } },
    orderBy: { season: 'desc' },
    select: { rating: true },
  });
  return last?.rating ?? null;
}

/**
 * Rates a battle that has just completed. Returns null when the battle is
 * unrated (no attack was made). The caller stores the result on the battle.
 */
export async function applyBattleRating(
  tx: Tx,
  battleId: string,
  state: {
    players: readonly [{ id: string }, { id: string }];
    winnerId: string | null;
    history: readonly unknown[];
  },
  now: Date,
): Promise<BattleRatingResult | null> {
  const ids = [state.players[0].id, state.players[1].id] as const;
  const scores = battleScores(state, ids);
  if (!scores) return null;
  const season = seasonKey(now);
  const [a, b] = ids;
  // Quick matches against players run by the game never touch the ladder.
  const bots = await tx.user.count({ where: { id: { in: [a, b] }, isBot: true } });
  if (bots > 0) return { season, rated: false, reason: 'practice' };
  const earlier = await tx.wikiBattle.count({
    where: {
      id: { not: battleId },
      ratingSeason: season,
      OR: [
        { challengerId: a, opponentId: b },
        { challengerId: b, opponentId: a },
      ],
    },
  });
  if (earlier >= RATED_GAMES_PER_PAIR) return { season, rated: false, reason: 'repeat_opponent' };

  // Both players' other battles may finish at the same moment; lock in id order.
  await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" IN (${a}, ${b}) ORDER BY "id" FOR UPDATE`;
  const rows = [await seasonRow(tx, a, season), await seasonRow(tx, b, season)] as const;
  const changes = rows.map((row, i) => {
    const other = rows[1 - i]!;
    const delta = ratingDelta(row, other, scores[i]!);
    return { row, score: scores[i]!, after: row.rating + delta };
  });
  for (const { row, score, after } of changes) {
    await tx.battleRating.update({
      where: { id: row.id },
      data: {
        rating: after,
        peak: Math.max(row.peak, after),
        games: { increment: 1 },
        wins: { increment: score === 1 ? 1 : 0 },
        losses: { increment: score === 0 ? 1 : 0 },
        draws: { increment: score === 0.5 ? 1 : 0 },
      },
    });
  }
  return {
    season,
    rated: true,
    changes: changes.map(({ row, after }) => ({
      userId: row.userId,
      before: row.rating,
      after,
    })),
  };
}

export interface LadderEntry {
  rank: number;
  userId: string;
  username: string;
  rating: number;
  peak: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  avatar: string | null;
  avatarCard: AvatarCardView | null;
}

export interface BattleLadder {
  season: string;
  label: string;
  endsAt: string;
  entries: LadderEntry[];
  /** The viewer's standing when signed in and not already in `entries`. */
  me: LadderEntry | null;
  /** Rows for `includeUserIds` (the viewer's friends) not already in `entries`. */
  friends: LadderEntry[];
  /** The viewer's starting rating this season when they have not played yet. */
  myStartRating: number | null;
  previous: { label: string; champions: Array<{ username: string; rating: number }> };
}

const entrySelect = {
  userId: true,
  rating: true,
  peak: true,
  games: true,
  wins: true,
  losses: true,
  draws: true,
  user: {
    select: {
      username: true,
      avatar: true,
      avatarCardId: true,
      avatarFocalX: true,
      avatarFocalY: true,
      avatarFrame: true,
      avatarCard: { select: avatarCardSelect },
    },
  },
} as const;

type EntryRow = Prisma.BattleRatingGetPayload<{ select: typeof entrySelect }>;

function toEntry(row: EntryRow, rank: number): LadderEntry {
  return {
    rank,
    userId: row.userId,
    username: row.user.username,
    rating: row.rating,
    peak: row.peak,
    games: row.games,
    wins: row.wins,
    losses: row.losses,
    draws: row.draws,
    avatar: row.user.avatar,
    avatarCard: toAvatarCardView(row.user),
  };
}

/** The most friends' rows the ladder adds below its top `LADDER_SIZE`. */
const LADDER_FRIENDS_MAX = 30;

/** Ranks share a number on equal ratings ("1, 2, 2, 4"). */
async function rankOf(season: string, rating: number): Promise<number> {
  return 1 + (await prisma.battleRating.count({ where: { season, rating: { gt: rating } } }));
}

export async function getBattleLadder(
  viewerId: string | null,
  now = new Date(),
  includeUserIds: readonly string[] = [],
): Promise<BattleLadder> {
  const season = seasonKey(now);
  const last = previousSeason(season);
  const [rows, champions, mine, friendRows] = await Promise.all([
    prisma.battleRating.findMany({
      where: { season, games: { gt: 0 }, user: { isHouse: false, isBot: false } },
      orderBy: [{ rating: 'desc' }, { games: 'desc' }, { updatedAt: 'asc' }],
      take: LADDER_SIZE,
      select: entrySelect,
    }),
    prisma.battleRating.findMany({
      where: { season: last, games: { gt: 0 }, user: { isHouse: false, isBot: false } },
      orderBy: [{ rating: 'desc' }, { games: 'desc' }, { updatedAt: 'asc' }],
      take: 3,
      select: { rating: true, user: { select: { username: true } } },
    }),
    viewerId
      ? prisma.battleRating.findUnique({
          where: { userId_season: { userId: viewerId, season } },
          select: entrySelect,
        })
      : null,
    includeUserIds.length > 0
      ? prisma.battleRating.findMany({
          where: {
            season,
            games: { gt: 0 },
            userId: { in: [...includeUserIds] },
            user: { isHouse: false, isBot: false },
          },
          orderBy: { rating: 'desc' },
          // Each friend below the top costs a rank count, so keep it bounded.
          take: LADDER_FRIENDS_MAX,
          select: entrySelect,
        })
      : [],
  ]);
  const entries: LadderEntry[] = [];
  for (const [index, row] of withRelated(rows, 'user').entries()) {
    const previous = entries[index - 1];
    entries.push(
      toEntry(row, previous && previous.rating === row.rating ? previous.rank : index + 1),
    );
  }
  const listed = viewerId !== null && entries.some((entry) => entry.userId === viewerId);
  const me =
    mine && mine.games > 0 && !listed ? toEntry(mine, await rankOf(season, mine.rating)) : null;
  const myStartRating =
    viewerId && (!mine || mine.games === 0)
      ? (mine?.rating ?? seasonStartRating(await lastRating(prisma, viewerId, season)))
      : null;
  const listedIds = new Set(entries.map((entry) => entry.userId));
  const friends = await Promise.all(
    withRelated(friendRows, 'user')
      .filter((row) => !listedIds.has(row.userId) && row.userId !== viewerId)
      .map(async (row) => toEntry(row, await rankOf(season, row.rating))),
  );
  friends.sort((a, b) => a.rank - b.rank);
  return {
    season,
    label: seasonLabel(season),
    endsAt: seasonBounds(season).end.toISOString(),
    entries,
    me,
    friends,
    myStartRating,
    previous: {
      label: seasonLabel(last),
      champions: withRelated(champions, 'user').map((row) => ({
        username: row.user.username,
        rating: row.rating,
      })),
    },
  };
}

/** The viewer's rating and rank this season, for the battle hub. */
export async function ladderStanding(userId: string, now = new Date()) {
  const season = seasonKey(now);
  const row = await prisma.battleRating.findUnique({
    where: { userId_season: { userId, season } },
    select: { rating: true, games: true },
  });
  if (row && row.games > 0) {
    return {
      season,
      label: seasonLabel(season),
      rating: row.rating,
      games: row.games,
      rank: await rankOf(season, row.rating),
    };
  }
  return {
    season,
    label: seasonLabel(season),
    rating: row?.rating ?? seasonStartRating(await lastRating(prisma, userId, season)),
    games: 0,
    rank: null,
  };
}
