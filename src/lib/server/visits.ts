/**
 * lib/server/visits.ts
 * ---------------------------------------------------------------------------
 * Counts visits per source, and works out what each source is worth: how many
 * of its visitors opened a pack, signed up, came back and played with others.
 */

import { cookies } from 'next/headers';

import { prisma } from '@/lib/prisma';
import { GUEST_PACK_KEY } from '@/lib/server/guild-activity';
import {
  calendarDaysBetween,
  DIRECT,
  isPaidSource,
  OTHER_LINKS,
  sourceFromAddress,
  TEST_SOURCE,
  type VisitKind,
} from '@/lib/visit-source';

const DAY_MS = 24 * 60 * 60 * 1000;
/** New labels accepted per day. Anyone can invent a link, so the rest share one row. */
const MAX_SOURCES_PER_DAY = 300;

export async function countVisit(kind: VisitKind, source: string, now = new Date()): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  await prisma.$executeRaw`
    INSERT INTO "visit_counts" ("day", "source", "kind", "count")
    SELECT ${day}::date,
      CASE WHEN (SELECT COUNT(*) FROM "visit_counts" WHERE "day" = ${day}::date) < ${MAX_SOURCES_PER_DAY}
        OR EXISTS (SELECT 1 FROM "visit_counts" WHERE "day" = ${day}::date AND "source" = ${source})
        THEN ${source} ELSE ${OTHER_LINKS} END,
      ${kind}, 1
    ON CONFLICT ("day", "source", "kind") DO UPDATE SET "count" = "visit_counts"."count" + 1`;
}

/**
 * The source of an account being created through Google. The label is in the
 * address the player goes back to, which NextAuth keeps in a cookie meanwhile.
 */
export async function googleSignupSource(): Promise<string> {
  try {
    const jar = await cookies();
    const address =
      jar.get('__Secure-next-auth.callback-url')?.value ??
      jar.get('next-auth.callback-url')?.value ??
      '';
    return sourceFromAddress(address) ?? DIRECT;
  } catch {
    return DIRECT;
  }
}

export interface Returns {
  cameBackDay1: boolean;
  cameBackDay7: boolean;
  /** On any day from the first to the seventh after signing up. */
  cameBackWeek: boolean;
}

/** What to note when a player plays, or null: only the week after signing up counts, once. */
export function returnToRecord(
  player: { createdAt: Date; timeZone: string | null; signupSource: string | null } & Returns,
  now: Date,
): Partial<Returns> | null {
  if (!player.signupSource) return null;
  const days = calendarDaysBetween(player.createdAt, now, player.timeZone);
  if (days < 1 || days > 7) return null;
  const back: Partial<Returns> = {};
  if (!player.cameBackWeek) back.cameBackWeek = true;
  if (days === 1 && !player.cameBackDay1) back.cameBackDay1 = true;
  if (days === 7 && !player.cameBackDay7) back.cameBackDay7 = true;
  return Object.keys(back).length > 0 ? back : null;
}

export interface SourceNumbers {
  source: string;
  visits: number;
  /** People who opened a first pack, before or after signing up. */
  firstPacks: number;
  signups: number;
  /**
   * Signups who opened a pack and are old enough for the day to be over, and how many
   * of them played on it. The week shares `day7Of`.
   */
  day1Of: number;
  day1: number;
  day7Of: number;
  day7: number;
  week: number;
  /** Signups who finished a trade or a battle with another real player. */
  social: number;
}

export interface VisitStats {
  days: number;
  sources: SourceNumbers[];
  total: SourceNumbers;
  unpaidSignups: number;
}

const COLUMNS = [
  'visits',
  'firstPacks',
  'signups',
  'day1Of',
  'day1',
  'day7Of',
  'day7',
  'week',
  'social',
] as const;

function noNumbers(source: string): SourceNumbers {
  return {
    source,
    visits: 0,
    firstPacks: 0,
    signups: 0,
    day1Of: 0,
    day1: 0,
    day7Of: 0,
    day7: 0,
    week: 0,
    social: 0,
  };
}

/** The last `days` days by source, best first. Bots, house accounts and `ownerEmails` are left out. */
export async function visitStats(
  days: number,
  ownerEmails: readonly string[] = [],
  now = new Date(),
): Promise<VisitStats> {
  const since = new Date(now.getTime() - days * DAY_MS);
  // Late enough for that day to be over in every time zone.
  const day1Over = new Date(now.getTime() - 2 * DAY_MS);
  const day7Over = new Date(now.getTime() - 8 * DAY_MS);
  const [visits, signups] = await Promise.all([
    prisma.visitCount.groupBy({
      by: ['source', 'kind'],
      where: { day: { gt: since }, source: { not: TEST_SOURCE } },
      _sum: { count: true },
    }),
    // "ownPacks": players whose first pack was opened with their account. Bought, themed
    // and monthly packs leave a purchase, the others a `recordPackOpening` row. A pack
    // opened before signing up is left out: "first_pack" above already counts it.
    prisma.$queryRaw<Array<Omit<SourceNumbers, 'visits' | 'firstPacks'> & { ownPacks: number }>>`
      WITH "real" AS (
        SELECT "id" FROM "users" WHERE NOT "isBot" AND NOT "isHouse"
      ), "new" AS (
        SELECT u.*,
          EXISTS (
            SELECT 1 FROM "player_activities" a
            WHERE a."userId" = u."id" AND a."kind" = 'PACK' AND a."createdAt" > ${since}
              AND starts_with(a."sourceKey", ${GUEST_PACK_KEY})
          ) AS "guestPack",
          EXISTS (
            SELECT 1 FROM "pack_purchases" p WHERE p."userId" = u."id"
          ) OR EXISTS (
            SELECT 1 FROM "player_activities" a
            WHERE a."userId" = u."id" AND a."kind" = 'PACK' AND a."createdAt" > ${since}
          ) AS "opened"
        FROM "users" u
        WHERE u."createdAt" > ${since}
          AND u."signupSource" IS NOT NULL AND u."signupSource" <> ${TEST_SOURCE}
          AND NOT u."isBot" AND NOT u."isHouse"
          AND NOT (u."email" = ANY(${[...ownerEmails]}::text[]))
      )
      SELECT "signupSource" AS "source",
        COUNT(*)::int AS "signups",
        COUNT(*) FILTER (WHERE "opened" AND NOT "guestPack")::int AS "ownPacks",
        COUNT(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "trades" t JOIN "real" r ON r."id" = t."receiverId"
          WHERE t."senderId" = u."id" AND t."status" = 'ACCEPTED'
        ) OR EXISTS (
          SELECT 1 FROM "trades" t JOIN "real" r ON r."id" = t."senderId"
          WHERE t."receiverId" = u."id" AND t."status" = 'ACCEPTED'
        ) OR EXISTS (
          SELECT 1 FROM "wiki_battles" b JOIN "real" r ON r."id" = b."opponentId"
          WHERE b."challengerId" = u."id" AND b."counted"
        ) OR EXISTS (
          SELECT 1 FROM "wiki_battles" b JOIN "real" r ON r."id" = b."challengerId"
          WHERE b."opponentId" = u."id" AND b."counted"
        ) OR EXISTS (
          SELECT 1 FROM "wiki_parties" g JOIN "real" r ON r."id" = ANY(g."memberIds")
          WHERE g."memberIds" @> ARRAY[u."id"] AND g."status" = 'finished' AND r."id" <> u."id"
        ))::int AS "social",
        COUNT(*) FILTER (WHERE "opened" AND u."createdAt" <= ${day1Over})::int AS "day1Of",
        COUNT(*) FILTER (WHERE "opened" AND "cameBackDay1" AND u."createdAt" <= ${day1Over})::int AS "day1",
        COUNT(*) FILTER (WHERE "opened" AND u."createdAt" <= ${day7Over})::int AS "day7Of",
        COUNT(*) FILTER (WHERE "opened" AND "cameBackDay7" AND u."createdAt" <= ${day7Over})::int AS "day7",
        COUNT(*) FILTER (WHERE "opened" AND "cameBackWeek" AND u."createdAt" <= ${day7Over})::int AS "week"
      FROM "new" u
      GROUP BY u."signupSource"`,
  ]);

  const bySource = new Map<string, SourceNumbers>();
  const row = (source: string) => {
    const known = bySource.get(source) ?? noNumbers(source);
    bySource.set(source, known);
    return known;
  };
  for (const { source, kind, _sum } of visits) {
    row(source)[kind === 'first_pack' ? 'firstPacks' : 'visits'] += _sum.count ?? 0;
  }
  for (const { ownPacks, ...numbers } of signups) {
    const known = row(numbers.source);
    Object.assign(known, numbers, { firstPacks: known.firstPacks + ownPacks });
  }

  const sources = [...bySource.values()].sort(
    (a, b) => b.signups - a.signups || b.visits - a.visits || a.source.localeCompare(b.source),
  );
  const total = noNumbers('total');
  for (const source of sources) for (const column of COLUMNS) total[column] += source[column];
  return {
    days,
    sources,
    total,
    unpaidSignups: sources
      .filter(({ source }) => !isPaidSource(source))
      .reduce((sum, { signups: count }) => sum + count, 0),
  };
}

export interface NewestPlayer {
  id: string;
  username: string;
  createdAt: Date;
  source: string | null;
  packs: number;
  battles: number;
  trades: number;
  bids: number;
  lots: number;
  friends: number;
}

/** The last people who signed up, and what each has done so far. Same players left out. */
export async function newestPlayers(
  ownerEmails: readonly string[] = [],
  limit = 30,
): Promise<NewestPlayer[]> {
  return prisma.$queryRaw<NewestPlayer[]>`
    WITH "new" AS (
      SELECT "id", "username", "createdAt", "signupSource", "packsOpened" FROM "users"
      WHERE NOT "isBot" AND NOT "isHouse" AND NOT ("email" = ANY(${[...ownerEmails]}::text[]))
        AND "signupSource" IS DISTINCT FROM ${TEST_SOURCE}
      ORDER BY "createdAt" DESC, "id" LIMIT ${limit}
    )
    SELECT u."id", u."username", u."createdAt", u."signupSource" AS "source", u."packsOpened" AS "packs",
      ((SELECT COUNT(*) FROM "wiki_battles" b WHERE b."challengerId" = u."id" AND b."counted")
        + (SELECT COUNT(*) FROM "wiki_battles" b WHERE b."opponentId" = u."id" AND b."counted")
        + (SELECT COUNT(*) FROM "wiki_parties" g
           WHERE g."memberIds" @> ARRAY[u."id"] AND g."status" = 'finished'))::int AS "battles",
      ((SELECT COUNT(*) FROM "trades" t WHERE t."senderId" = u."id" AND t."status" = 'ACCEPTED')
        + (SELECT COUNT(*) FROM "trades" t
           WHERE t."receiverId" = u."id" AND t."status" = 'ACCEPTED'))::int AS "trades",
      (SELECT COUNT(*) FROM "bids" b WHERE b."bidderId" = u."id")::int AS "bids",
      (SELECT COUNT(*) FROM "auctions" a WHERE a."sellerId" = u."id")::int AS "lots",
      ((SELECT COUNT(*) FROM "friendships" f
          WHERE f."requesterId" = u."id" AND f."status" = 'ACCEPTED')
        + (SELECT COUNT(*) FROM "friendships" f
           WHERE f."addresseeId" = u."id" AND f."status" = 'ACCEPTED'))::int AS "friends"
    FROM "new" u
    ORDER BY u."createdAt" DESC, u."id"`;
}
