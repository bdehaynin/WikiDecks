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

/** What to note when a player is seen, or null: only two days count, once each. */
export function returnToRecord(
  player: {
    createdAt: Date;
    timeZone: string | null;
    signupSource: string | null;
    cameBackDay1: boolean;
    cameBackDay7: boolean;
  },
  now: Date,
): { cameBackDay1: true } | { cameBackDay7: true } | null {
  if (!player.signupSource) return null;
  const days = calendarDaysBetween(player.createdAt, now, player.timeZone);
  if (days === 1 && !player.cameBackDay1) return { cameBackDay1: true };
  if (days === 7 && !player.cameBackDay7) return { cameBackDay7: true };
  return null;
}

export interface SourceNumbers {
  source: string;
  visits: number;
  /** People who opened a first pack, before or after signing up. */
  firstPacks: number;
  signups: number;
  /** Signups old enough for the day to be over, and how many of them came back on it. */
  day1Of: number;
  day1: number;
  day7Of: number;
  day7: number;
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
      )
      SELECT "signupSource" AS "source",
        COUNT(*)::int AS "signups",
        COUNT(*) FILTER (WHERE (EXISTS (
          SELECT 1 FROM "pack_purchases" p WHERE p."userId" = u."id"
        ) OR EXISTS (
          SELECT 1 FROM "player_activities" a
          WHERE a."userId" = u."id" AND a."kind" = 'PACK' AND a."createdAt" > ${since}
        )) AND NOT EXISTS (
          SELECT 1 FROM "player_activities" a
          WHERE a."userId" = u."id" AND a."kind" = 'PACK' AND a."createdAt" > ${since}
            AND starts_with(a."sourceKey", ${GUEST_PACK_KEY})
        ))::int AS "ownPacks",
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
        COUNT(*) FILTER (WHERE u."createdAt" <= ${new Date(now.getTime() - 2 * DAY_MS)})::int AS "day1Of",
        COUNT(*) FILTER (WHERE u."cameBackDay1" AND u."createdAt" <= ${new Date(now.getTime() - 2 * DAY_MS)})::int AS "day1",
        COUNT(*) FILTER (WHERE u."createdAt" <= ${new Date(now.getTime() - 8 * DAY_MS)})::int AS "day7Of",
        COUNT(*) FILTER (WHERE u."cameBackDay7" AND u."createdAt" <= ${new Date(now.getTime() - 8 * DAY_MS)})::int AS "day7"
      FROM "users" u
      WHERE u."createdAt" > ${since}
        AND u."signupSource" IS NOT NULL AND u."signupSource" <> ${TEST_SOURCE}
        AND NOT u."isBot" AND NOT u."isHouse"
        AND NOT (u."email" = ANY(${[...ownerEmails]}::text[]))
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
