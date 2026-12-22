/**
 * lib/server/accent-search.ts
 * ---------------------------------------------------------------------------
 * "Pokemon" finds "Pokémon". Titles keep Wikipedia's accents and players
 * mostly type without them, so a plain search also asks for the cards whose
 * title is the same once its accents are gone.
 */

import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { ACCENTED_LETTERS, accentSpellings, cardSearch, PLAIN_LETTERS } from '@/lib/search-text';

/** Most cards one search adds, the most read articles first. */
const MATCH_LIMIT = 500;
/** With this many plain matches in the catalogue, the search already works. */
const ENOUGH_PLAIN_MATCHES = 60;
/** The accents are a bonus: the search itself never waits longer for them. */
const TIME_LIMIT_MS = 1_500;

/** Where to look: the whole catalogue, or the few cards a list can show. */
export type AccentScope =
  'catalogue' | 'auctions' | { soldBy: string } | { ownedBy: string } | { wishedBy: string };

/** A title without its accents, in SQL, to compare with `accentPattern`. */
export function plainTitleSql(title: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`translate(lower(${title}), ${ACCENTED_LETTERS}, ${PLAIN_LETTERS})`;
}

/** The `LIKE` pattern for `plainTitleSql`, or null when accents cannot help. */
export function accentPattern(typed: string | null | undefined): string | null {
  const search = cardSearch(typed).slice(0, 100);
  // Someone who typed an accent knows the spelling.
  if (search.length < 3 || !/^[\x20-\x7e]+$/.test(search) || !/[a-z]/i.test(search)) return null;
  return `%${search.toLowerCase().replace(/[\\%]/g, '\\$&')}%`;
}

function scopeSql(scope: AccentScope, pattern: string): Prisma.Sql | null {
  if (scope === 'auctions') {
    return Prisma.sql`c.id IN (SELECT uc."cardId" FROM auctions a
      JOIN user_cards uc ON uc.id = a."userCardId" WHERE a.status = 'ACTIVE')`;
  }
  if (typeof scope === 'object') {
    if ('soldBy' in scope) {
      return Prisma.sql`c.id IN (SELECT uc."cardId" FROM auctions a
        JOIN user_cards uc ON uc.id = a."userCardId" WHERE a."sellerId" = ${scope.soldBy})`;
    }
    return 'ownedBy' in scope
      ? Prisma.sql`c.id IN (SELECT "cardId" FROM user_cards WHERE "userId" = ${scope.ownedBy})`
      : Prisma.sql`c.id IN (SELECT "cardId" FROM profile_wishlist WHERE "userId" = ${scope.wishedBy})`;
  }
  // The title index cannot ignore accents, so it is asked for each accented
  // spelling of the longest word; the whole title is then checked on those.
  const longest = (pattern.match(/[a-z0-9]+/g) ?? []).sort((a, b) => b.length - a.length)[0] ?? '';
  if (longest.length < 3) return null;
  const spellings = [longest, ...accentSpellings(longest)].map((word) => `%${word}%`);
  return Prisma.sql`c."displayTitle" ILIKE ANY (${spellings})
    AND (SELECT COUNT(*) FROM (
      SELECT 1 FROM cards WHERE "displayTitle" ILIKE ${pattern} LIMIT ${ENOUGH_PLAIN_MATCHES}
    ) plain) < ${ENOUGH_PLAIN_MATCHES}`;
}

/** Ids of the cards a search misses only because of accents. Never throws. */
export async function accentMatches(
  typed: string | null | undefined,
  scope: AccentScope,
): Promise<string[]> {
  const pattern = accentPattern(typed);
  const within = pattern ? scopeSql(scope, pattern) : null;
  if (!pattern || !within) return [];
  try {
    const [, rows] = await prisma.$transaction([
      prisma.$executeRaw`SELECT set_config('statement_timeout', ${String(TIME_LIMIT_MS)}, true)`,
      prisma.$queryRaw<{ id: string }[]>`
        SELECT c.id FROM cards c
        WHERE ${within} AND ${plainTitleSql(Prisma.sql`c."displayTitle"`)} LIKE ${pattern}
          AND c."displayTitle" NOT ILIKE ${pattern}
        ORDER BY c.pageviews DESC LIMIT ${MATCH_LIMIT}`,
    ]);
    return rows.map((row) => row.id);
  } catch (error) {
    console.warn('[accent-search] skipped:', error);
    return [];
  }
}
