import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import type { AvatarCardView } from '@/lib/avatar';
import type { DisplayCard } from '@/lib/card-types';
import {
  NOT_A_PERSON_PATTERN,
  PERSON_MARKER_PATTERN,
  PERSON_SUBJECT_PATTERN,
  PERSON_SUBJECTS_NEEDED,
} from '@/lib/categories/person';
import {
  CONTEST_BOARD_SIZE,
  CONTEST_POINTS_BY_RARITY,
  contestPrize,
  contestThemeForWeek,
  type ContestTheme,
} from '@/lib/contests';
import { guildWeek } from '@/lib/guilds';
import { prisma } from '@/lib/prisma';
import { boardRowsFor, cachedBoard, WEEKLY_BOARD_CACHE_MS } from './board-cache';
import { RARITY_TIERS, rarityRank } from '@/lib/scoring';
import { MAX_PERSISTED_CATEGORIES } from '@/lib/wikipedia';
import { avatarCardSelect, toAvatarCardView } from '../avatar';
import { CARD_FACE_SELECT } from './card-face-select';
import { faceRowToDisplayCard } from './season-recap';
import { retryPayout } from './transaction-errors';

type Week = ReturnType<typeof guildWeek>;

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
    /** The winner's free PRO pack: id to open it, and whether it was opened. */
    proPack: { resultId: string; opened: boolean } | null;
    prizeCards: ContestPrizeCard[];
  } | null;
}

/** Weeks about things and places. One card in four to seven was a person. */
const NO_PEOPLE_THEMES = new Set([
  'places-travel',
  'built-world-transport',
  'food-everyday-culture',
]);

/**
 * SQL condition on `c` (cards) for the week's theme.
 *
 * The themes come from Wikipedia's tree of categories, which ties people to almost anything:
 * "1998 births" is as near to Nature as to History, "20th-century American people" leads to
 * Places. Actors and footballers do not count in a week about animals, cities, bridges or food.
 * Naturalists and famous animals still count for Nature, since their own subjects are nearer
 * than their year of birth.
 */
function themeCondition(theme: ContestTheme) {
  const inTheme = Prisma.sql`c."themedPackKeys" @> ARRAY[${theme.slug}]::text[]`;
  // The rules of `isPersonByCategories`: the most famous people lost their year of birth when
  // their list of categories was cut.
  const person = Prisma.sql`(
    SELECT bool_or(category ~ ${PERSON_MARKER_PATTERN}) OR (
      count(*) >= ${MAX_PERSISTED_CATEGORIES}
      AND NOT bool_or(category ~ ${NOT_A_PERSON_PATTERN})
      AND count(*) FILTER (WHERE category ~ ${PERSON_SUBJECT_PATTERN}) >= ${PERSON_SUBJECTS_NEEDED}
    )
    FROM unnest(c.categories) AS category
  ) IS TRUE`;
  if (NO_PEOPLE_THEMES.has(theme.slug)) return Prisma.sql`${inTheme} AND NOT ${person}`;
  if (theme.slug !== 'nature-environment') return inTheme;
  return Prisma.sql`${inTheme} AND NOT (
    c."themedPackKeys" @> ARRAY['history-society']::text[] AND ${person}
  )`;
}

const pointsCase = Prisma.raw(
  `CASE c.rarity ${RARITY_TIERS.map((tier) => `WHEN '${tier}' THEN ${CONTEST_POINTS_BY_RARITY[tier]}`).join(' ')} ELSE 0 END`,
);

/**
 * Every player's contest score for the week, ranked: one entry per card of
 * the theme that the player first owned during the week (no copy acquired
 * before the week starts). Game-run players and accounts kept off the
 * boards never rank.
 *
 * `acquiredAt` is when a copy was minted, and it stays with the copy: one bought or
 * traded this week joins its new owner's collection on the day it changed hands
 * (`moved`). A card the player already had and gave away during the week is not
 * new when it, or another copy, comes back: two friends swapping old cards score nothing.
 *
 * A lot changes hands when its clock runs out, however late it is settled: one that ends on
 * Sunday night and is settled on Monday belongs to the week that ended.
 */
function scoresSql(week: Week, theme: ContestTheme) {
  return Prisma.sql`
    WITH moves AS (
      SELECT a."sellerId" AS giver, a."highestBidderId" AS taker, a."userCardId" AS copy,
        LEAST(a."updatedAt", a."expiresAt") AS at
      FROM auctions a
      WHERE a.status = 'COMPLETED' AND a."highestBidderId" IS NOT NULL
        AND a."updatedAt" >= ${week.start} AND a."expiresAt" >= ${week.start}
      UNION ALL
      SELECT CASE tc.side WHEN 'RECEIVER' THEN t."receiverId" ELSE t."senderId" END,
        CASE tc.side WHEN 'RECEIVER' THEN t."senderId" ELSE t."receiverId" END,
        tc."userCardId", t."resolvedAt"
      FROM trades t JOIN trade_cards tc ON tc."tradeId" = t.id
      WHERE t.status = 'ACCEPTED'
        AND t."resolvedAt" >= ${week.start}
    ), moved AS (
      SELECT * FROM moves WHERE at < ${week.end}
    ), late AS (
      -- Copies that changed hands between the end of the week and the payout: they count for
      -- the player who held them when the week ended.
      SELECT DISTINCT ON (m.copy) uc.id, m.giver AS "userId", uc."cardId", uc."acquiredAt"
      FROM moves m JOIN user_cards uc ON uc.id = m.copy
      WHERE m.at >= ${week.end} ORDER BY m.copy, m.at
    ), received AS (
      SELECT DISTINCT uc.id, m.taker AS "userId", uc."cardId"
      FROM moved m JOIN user_cards uc ON uc.id = m.copy LEFT JOIN late l ON l.id = m.copy
      WHERE COALESCE(l."userId", uc."userId") = m.taker
    ), given AS (
      SELECT DISTINCT m.giver AS "userId", uc."cardId"
      FROM moved m JOIN user_cards uc ON uc.id = m.copy AND uc."acquiredAt" < ${week.start}
      -- A copy that only passed through this week was never the giver's before it.
      WHERE NOT EXISTS (
        SELECT 1 FROM moved b
        WHERE b.copy = m.copy AND b.taker = m.giver AND b.at < m.at
      )
      UNION
      -- Nor is a copy new to someone who traded or sold it in an earlier week.
      SELECT r."userId", r."cardId" FROM received r
      WHERE EXISTS (
          SELECT 1 FROM trade_cards tc JOIN trades t ON t.id = tc."tradeId"
          WHERE tc."userCardId" = r.id AND t.status = 'ACCEPTED' AND t."resolvedAt" < ${week.start}
            AND CASE tc.side WHEN 'RECEIVER' THEN t."receiverId" ELSE t."senderId" END = r."userId"
        ) OR EXISTS (
          SELECT 1 FROM auctions a
          WHERE a."userCardId" = r.id AND a."sellerId" = r."userId"
            AND a.status = 'COMPLETED' AND LEAST(a."updatedAt", a."expiresAt") < ${week.start}
        )
    ), joined AS (
      SELECT "userId", "cardId" FROM user_cards
      WHERE "acquiredAt" >= ${week.start} AND "acquiredAt" < ${week.end}
        AND id NOT IN (SELECT id FROM late)
      UNION
      SELECT "userId", "cardId" FROM late
      WHERE "acquiredAt" >= ${week.start} AND "acquiredAt" < ${week.end}
      UNION
      SELECT "userId", "cardId" FROM received
    ), fresh AS (
      SELECT j."userId", j."cardId"
      FROM joined j
      JOIN users u ON u.id = j."userId"
        AND NOT u."isBot" AND NOT u."isHouse" AND NOT u."guildScoringDisabled"
      WHERE NOT EXISTS (
          SELECT 1 FROM user_cards e
          WHERE e."userId" = j."userId" AND e."cardId" = j."cardId"
            AND e."acquiredAt" < ${week.start}
            AND NOT EXISTS (SELECT 1 FROM received r WHERE r.id = e.id)
            AND NOT EXISTS (SELECT 1 FROM late l WHERE l.id = e.id)
        )
        AND NOT EXISTS (
          SELECT 1 FROM late e
          WHERE e."userId" = j."userId" AND e."cardId" = j."cardId"
            AND e."acquiredAt" < ${week.start}
            AND NOT EXISTS (SELECT 1 FROM received r WHERE r.id = e.id)
        )
        AND NOT EXISTS (
          SELECT 1 FROM given g
          WHERE g."userId" = j."userId" AND g."cardId" = j."cardId"
        )
    ), scored AS (
      SELECT f."userId", SUM(${pointsCase})::int AS score, COUNT(*)::int AS cards
      FROM fresh f JOIN cards c ON c.id = f."cardId"
      WHERE ${themeCondition(theme)}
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
  const theme = contestThemeForWeek(week.start.getTime());
  const ranked = await cachedBoard(`contest:${week.key}`, now, WEEKLY_BOARD_CACHE_MS, () =>
    prisma.$queryRaw<RankedRow[]>(Prisma.sql`${scoresSql(week, theme)} ORDER BY rank`),
  );
  // Friends' rows ride along so the Friends filter can show them anywhere.
  const rows = boardRowsFor(ranked, CONTEST_BOARD_SIZE, viewerId, includeUserIds);
  const total = ranked.length;

  const users = await prisma.user.findMany({
    where: { id: { in: rows.map((row) => row.userId) } },
    select: {
      id: true,
      username: true,
      avatar: true,
      avatarCardId: true,
      avatarFocalX: true,
      avatarFocalY: true,
      avatarFrame: true,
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
        proPack: result.proPack
          ? { resultId: result.id, opened: result.proPackOpenedAt !== null }
          : null,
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
    players,
    me: mine ? { rank: mine.rank, score: mine.score, cards: mine.cards, total } : null,
    lastWeek,
  };
}

/**
 * Pay out the contest of the week that just ended: rank everyone, pay the
 * coins, give the winner a free PRO pack to open and store each result. `settledAt` on the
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
  return retryPayout(() =>
    prisma.$transaction(
      async (tx) => {
        // A second tick waits here, then finds the week settled.
        await tx.$queryRaw`SELECT 1 FROM weekly_contests WHERE "weekKey" = ${previous.key} FOR UPDATE`;
        const contest = await tx.weeklyContest.findUniqueOrThrow({
          where: { weekKey: previous.key },
        });
        if (contest.settledAt) {
          return {
            alreadySettled: true,
            week: previous.key,
            participants: 0,
            coins: 0,
            proPacks: 0,
          };
        }
        const rows = await tx.$queryRaw<RankedRow[]>(Prisma.sql`
            ${scoresSql(previous, theme)} ORDER BY rank
          `);
        let coins = 0;
        let proPacks = 0;
        const results: Prisma.ContestResultCreateManyInput[] = [];
        for (const row of rows) {
          const prize = contestPrize(row.rank, row.score);
          coins += prize.coins;
          if (prize.proPack) proPacks += 1;
          results.push({
            userId: row.userId,
            weekKey: previous.key,
            theme: theme.slug,
            rank: row.rank,
            score: row.score,
            coins: prize.coins,
            // The winner opens the PRO pack later, from the Packs page.
            proPack: prize.proPack,
          });
        }
        if (results.length > 0) {
          await tx.contestResult.createMany({ data: results });
        }
        await tx.weeklyContest.update({
          where: { weekKey: previous.key },
          data: { theme: theme.slug, settledAt: new Date(now) },
        });
        // Last and in one go: everyone paid is locked until the transaction ends.
        await tx.$executeRaw`
            UPDATE users u SET coins = u.coins + r.coins, "updatedAt" = CURRENT_TIMESTAMP
            FROM contest_results r
            WHERE r."weekKey" = ${previous.key} AND r."userId" = u.id AND r.coins > 0
          `;
        return {
          alreadySettled: false,
          week: previous.key,
          theme: theme.slug,
          participants: results.length,
          coins,
          proPacks,
        };
      },
      { timeout: 120_000 },
    ),
  );
}
