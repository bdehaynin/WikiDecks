/**
 * lib/server/visits.ts
 * ---------------------------------------------------------------------------
 * Counts visits per source, and works out what each source is worth: how many
 * of its visitors signed up, opened a pack and came back.
 */

import { cookies } from 'next/headers';

import { prisma } from '@/lib/prisma';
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
  /** Packs opened without an account. */
  firstPacks: number;
  signups: number;
  /** Signups who opened a pack with their account. */
  opened: number;
  /** Signups old enough for the day to be over, and how many of them came back on it. */
  day1Of: number;
  day1: number;
  day7Of: number;
  day7: number;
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
  'opened',
  'day1Of',
  'day1',
  'day7Of',
  'day7',
] as const;

function noNumbers(source: string): SourceNumbers {
  return {
    source,
    visits: 0,
    firstPacks: 0,
    signups: 0,
    opened: 0,
    day1Of: 0,
    day1: 0,
    day7Of: 0,
    day7: 0,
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
    prisma.$queryRaw<Array<Omit<SourceNumbers, 'visits' | 'firstPacks'>>>`
      SELECT "signupSource" AS "source",
        COUNT(*)::int AS "signups",
        COUNT(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "pack_purchases" p WHERE p."userId" = u."id"
        ))::int AS "opened",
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
  for (const numbers of signups) Object.assign(row(numbers.source), numbers);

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
