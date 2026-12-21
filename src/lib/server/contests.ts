import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import type { AvatarCardView } from '@/lib/avatar';
import type { DisplayCard } from '@/lib/card-types';
import {
  CONTEST_BOARD_SIZE,
  CONTEST_POINTS_BY_RARITY,
  contestPrize,
  contestThemeForWeek,
  type ContestTheme,
} from '@/lib/contests';
import { guildWeek } from '@/lib/guilds';
import { prisma } from '@/lib/prisma';
import { RARITY_TIERS, rarityRank, type RarityTier } from '@/lib/scoring';
import { avatarCardSelect, toAvatarCardView } from '../avatar';
import { CARD_FACE_SELECT } from './card-face-select';
import { faceRowToDisplayCard } from './season-recap';
import { isTransactionConflict } from './transaction-errors';
import { getTrendingToday } from './trending';

type Week = ReturnType<typeof guildWeek>;
type Db = Prisma.TransactionClient | typeof prisma;

export interface ContestRow {
  rank: number;
  userId: string;
  username: string;
  avatar: string | null;
  avatarCard: AvatarCardView | null;
  score: number;
  cards: number;
}

/** A prize card, drawn like any card face so the prize reads as real cards. */
export type ContestPrizeCard = DisplayCard;

export interface WeeklyContestBoard {
  weekKey: string;
  theme: ContestTheme;
  next: ContestTheme;
  weekEnd: string;
  endsInMs: number;
  totalPlayers: number;
  /** Trends weeks: how many trending articles are cards in the game so far. */
  trendingCards: number | null;
  /** Top of the board, then (when the viewer is further down) their neighbours. */
  players: ContestRow[];
  me: { rank: number; score: number; cards: number; total: number } | null;
  /** The viewer's settled result in last week's contest. */
  lastWeek: {
    weekKey: string;
    themeName: string;
    rank: number;
    score: number;
    coins: number;
    prizeCards: ContestPrizeCard[];
  } | null;
}

/**
 * The week's contest row, created on first use. On a trends week, today's
 * trending list is folded in once per UTC day, so the theme grows through
 * the week. Best-effort: when Wikipedia is unreachable the day is retried
 * on a later read.
 */
export async function ensureContest(week: Week, now = new Date()) {
  const theme = contestThemeForWeek(week.start.getTime());
  const row = await prisma.weeklyContest.upsert({
    where: { weekKey: week.key },
    create: { weekKey: week.key, theme: theme.slug },
    update: {},
  });
  if (theme.kind !== 'trending' || now >= week.end) return row;
  const day = now.toISOString().slice(0, 10);
  if (row.trendingDays.includes(day)) return row;
  const articles = await getTrendingToday(now);
  if (articles.length === 0) return row;
  const titles = [...new Set([...row.trendingTitles, ...articles.map((article) => article.title)])];
  return prisma.weeklyContest.update({
    where: { weekKey: week.key },
    data: { trendingTitles: titles, trendingDays: [...row.trendingDays, day] },
  });
}

/** SQL condition on `c` (cards) for the week's theme. */
function themeCondition(theme: ContestTheme, trendingTitles: readonly string[]) {
  if (theme.kind === 'trending') {
    if (trendingTitles.length === 0) return Prisma.sql`FALSE`;
    return Prisma.sql`c."wikiTitle" = ANY(${[...trendingTitles]}::text[])`;
  }
  return Prisma.sql`c."themedPackKeys" @> ARRAY[${theme.slug}]::text[]`;
}

const pointsCase = Prisma.raw(
  `CASE c.rarity ${RARITY_TIERS.map((tier) => `WHEN '${tier}' THEN ${CONTEST_POINTS_BY_RARITY[tier]}`).join(' ')} ELSE 0 END`,
);

/**
 * Every player's contest score for the week, ranked: one entry per card of
 * the theme that the player first owned during the week (no copy acquired
 * before the week starts). Game-run players and accounts kept off the
 * boards never rank.
 */
function scoresSql(week: Week, theme: ContestTheme, trendingTitles: readonly string[]) {
  return Prisma.sql`
    WITH fresh AS (
      SELECT DISTINCT uc."userId", uc."cardId"
      FROM user_cards uc
      JOIN users u ON u.id = uc."userId"
        AND NOT u."isBot" AND NOT u."isHouse" AND NOT u."guildScoringDisabled"
      WHERE uc."acquiredAt" >= ${week.start} AND uc."acquiredAt" < ${week.end}
        AND NOT EXISTS (
          SELECT 1 FROM user_cards e
          WHERE e."userId" = uc."userId" AND e."cardId" = uc."cardId"
            AND e."acquiredAt" < ${week.start}
        )
    ), scored AS (
      SELECT f."userId", SUM(${pointsCase})::int AS score, COUNT(*)::int AS cards
      FROM fresh f JOIN cards c ON c.id = f."cardId"
      WHERE ${themeCondition(theme, trendingTitles)}
      GROUP BY f."userId"
    )
    SELECT "userId", score, cards,
      ROW_NUMBER() OVER (ORDER BY score DESC, cards DESC, "userId" ASC)::int AS rank,
      COUNT(*) OVER ()::int AS total
    FROM scored
  `;
}

interface RankedRow {
  userId: string;
  score: number;
  cards: number;
  rank: number;
  total: number;
}

export async function getWeeklyContestBoard(
  viewerId: string | null,
  now = Date.now(),
  includeUserIds: readonly string[] = [],
): Promise<WeeklyContestBoard> {
  const week = guildWeek(now);
  const contest = await ensureContest(week, new Date(now));
  const theme = contestThemeForWeek(week.start.getTime());
  const viewer = viewerId ?? '';
  // Friends' rows ride along so the Friends filter can show them anywhere.
  const extra = [...includeUserIds];
  const rows = await prisma.$queryRaw<RankedRow[]>(Prisma.sql`
    WITH ranked AS (${scoresSql(week, theme, contest.trendingTitles)}),
    me AS (SELECT rank FROM ranked WHERE "userId" = ${viewer})
    SELECT * FROM ranked r
    WHERE r.rank <= ${CONTEST_BOARD_SIZE}
      OR r.rank BETWEEN (SELECT rank FROM me) - 2 AND (SELECT rank FROM me) + 2
      OR r."userId" = ANY(${extra}::text[])
    ORDER BY r.rank
  `);
  const total = rows[0]?.total ?? 0;

  const users = await prisma.user.findMany({
    where: { id: { in: rows.map((row) => row.userId) } },
    select: {
      id: true,
      username: true,
      avatar: true,
      avatarCardId: true,
      avatarFocalX: true,
      avatarFocalY: true,
      avatarCard: { select: avatarCardSelect },
    },
  });
  const byId = new Map(users.map((user) => [user.id, user]));
  const players: ContestRow[] = rows.flatMap((row) => {
    const user = byId.get(row.userId);
    if (!user) return [];
    return [
      {
        rank: row.rank,
        userId: row.userId,
        username: user.username,
        avatar: user.avatar,
        avatarCard: toAvatarCardView(user),
        score: row.score,
        cards: row.cards,
      },
    ];
  });
  const mine = viewerId ? rows.find((row) => row.userId === viewerId) : undefined;

  let trendingCards: number | null = null;
  if (theme.kind === 'trending') {
    trendingCards =
      contest.trendingTitles.length === 0
        ? 0
        : await prisma.card.count({
            where: { wikiTitle: { in: contest.trendingTitles }, isSensitive: false },
          });
  }

  let lastWeek: WeeklyContestBoard['lastWeek'] = null;
  if (viewerId) {
    const previous = guildWeek(week.start.getTime() - 1);
    const result = await prisma.contestResult.findUnique({
      where: { userId_weekKey: { userId: viewerId, weekKey: previous.key } },
    });
    if (result) {
      const rows = await prisma.card.findMany({
        where: { id: { in: result.prizeCardIds } },
        select: CARD_FACE_SELECT,
      });
      rows.sort((a, b) => rarityRank(b.rarity) - rarityRank(a.rarity));
      const cards = rows.map((row) =>
        faceRowToDisplayCard(row as Parameters<typeof faceRowToDisplayCard>[0], result.createdAt),
      );
      lastWeek = {
        weekKey: previous.key,
        themeName: contestThemeForWeek(previous.start.getTime()).name,
        rank: result.rank,
        score: result.score,
        coins: result.coins,
        prizeCards: cards,
      };
    }
  }

  return {
    weekKey: week.key,
    theme,
    next: contestThemeForWeek(week.end.getTime()),
    weekEnd: week.end.toISOString(),
    endsInMs: week.resetInMs,
    totalPlayers: total,
    trendingCards,
    players,
    me: mine ? { rank: mine.rank, score: mine.score, cards: mine.cards, total } : null,
    lastWeek,
  };
}

/**
 * Draw the prize pack: one card per slot at that slot's rarity, from the
 * week's theme, preferring cards the winner doesn't own yet. A slot whose
 * rarity the theme lacks takes the nearest rarer-to-commoner tier the theme
 * has, then falls back to the whole catalogue.
 */
async function drawPrizeCards(
  tx: Db,
  userId: string,
  slots: readonly RarityTier[],
  theme: ContestTheme,
  trendingTitles: readonly string[],
): Promise<string[]> {
  const picked: string[] = [];
  for (const tier of slots) {
    const order = [tier, ...RARITY_TIERS.filter((t) => rarityRank(t) < rarityRank(tier)).reverse()];
    let id: string | null = null;
    for (const condition of [themeCondition(theme, trendingTitles), Prisma.sql`TRUE`]) {
      for (const rarity of order) {
        const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT c.id FROM cards c
          WHERE ${condition} AND c.rarity = ${rarity}::"Rarity" AND NOT c."isSensitive"
            AND NOT (c.id = ANY(${picked}::text[]))
          ORDER BY (EXISTS (
            SELECT 1 FROM user_cards o WHERE o."userId" = ${userId} AND o."cardId" = c.id
          )), random()
          LIMIT 1
        `);
        if (rows[0]) {
          id = rows[0].id;
          break;
        }
      }
      if (id) break;
    }
    if (id) picked.push(id);
  }
  return picked;
}

/**
 * Pay out the contest of the week that just ended: rank everyone, pay the
 * coins, grant the prize packs and store each result. `settledAt` on the
 * week's row makes a retried or double-fired tick pay each week once.
 */
export async function settleContestWeek(now = Date.now()) {
  const previous = guildWeek(guildWeek(now).start.getTime() - 1);
  const theme = contestThemeForWeek(previous.start.getTime());
  await prisma.weeklyContest.upsert({
    where: { weekKey: previous.key },
    create: { weekKey: previous.key, theme: theme.slug },
    update: {},
  });
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const contest = await tx.weeklyContest.findUniqueOrThrow({
            where: { weekKey: previous.key },
          });
          if (contest.settledAt) {
            return {
              alreadySettled: true,
              week: previous.key,
              participants: 0,
              coins: 0,
              cards: 0,
            };
          }
          const rows = await tx.$queryRaw<RankedRow[]>(Prisma.sql`
            ${scoresSql(previous, theme, contest.trendingTitles)} ORDER BY rank
          `);
          let coins = 0;
          let cards = 0;
          const results: Prisma.ContestResultCreateManyInput[] = [];
          for (const row of rows) {
            const prize = contestPrize(row.rank, row.score);
            const prizeCardIds =
              prize.pack.length > 0
                ? await drawPrizeCards(tx, row.userId, prize.pack, theme, contest.trendingTitles)
                : [];
            if (prize.coins > 0) {
              await tx.user.update({
                where: { id: row.userId },
                data: { coins: { increment: prize.coins } },
              });
            }
            if (prizeCardIds.length > 0) {
              await tx.userCard.createMany({
                // Dated inside the week they were won in, so a prize never
                // scores in the contest that has just started.
                data: prizeCardIds.map((cardId) => ({
                  userId: row.userId,
                  cardId,
                  acquiredAt: new Date(previous.end.getTime() - 1),
                })),
              });
            }
            coins += prize.coins;
            cards += prizeCardIds.length;
            results.push({
              userId: row.userId,
              weekKey: previous.key,
              theme: theme.slug,
              rank: row.rank,
              score: row.score,
              coins: prize.coins,
              prizeCardIds,
            });
          }
          if (results.length > 0) {
            await tx.contestResult.createMany({ data: results, skipDuplicates: true });
          }
          await tx.weeklyContest.update({
            where: { weekKey: previous.key },
            data: { settledAt: new Date(now) },
          });
          return {
            alreadySettled: false,
            week: previous.key,
            theme: theme.slug,
            participants: results.length,
            coins,
            cards,
          };
        },
        { isolationLevel: 'Serializable', timeout: 120_000 },
      );
    } catch (error) {
      if (attempt >= 2 || !isTransactionConflict(error)) throw error;
    }
  }
}
