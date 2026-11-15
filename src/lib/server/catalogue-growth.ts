/**
 * lib/server/catalogue-growth.ts
 * ---------------------------------------------------------------------------
 * Bulk catalogue growth: mint many fresh Wikipedia articles into Cards in
 * one call.
 *
 * Pack discovery (`server/pack-resolver.ts`) grows the catalogue a few
 * cards at a time during ordinary play, bounded tightly because it runs
 * inside a purchase request. This module has no such latency budget - it
 * exists for the cron tick in `app/api/cron/catalogue-grow` and for the
 * owner to call directly ahead of launch - so it mints as many cards as
 * fit in its time budget instead of a handful per opening.
 *
 * Titles are checked against the catalogue *before* any Wikimedia metrics
 * call, and fetched through `getCardProfiles`'s batched action-API query
 * rather than one `getOrCreateWikiCard` call per title: at this volume,
 * resolving titles one at a time would multiply Wikimedia traffic for a
 * catalogue that is already mature enough to skip most random titles as
 * duplicates.
 */

import { prisma } from '@/lib/prisma';
import { fetchRandomTitles } from '@/lib/wikipedia';
import { getEnvironmentCardProfiles as getCardProfiles } from './environment-card-profiles';
import { persistProfile } from './wiki-card-resolver';
import { CATALOGUE_GROWTH_BYTES_SQL, hasCatalogueStorageHeadroom } from './catalogue-storage';

/** `list=random` hands back at most 10 titles per call (see `fetchRandomTitles`). */
const RANDOM_TITLES_PER_FETCH = 10;
/** One outer retry after fetchRandomTitles exhausts its own HTTP retries. */
const RANDOM_FEED_RETRIES = 1;
const RANDOM_FEED_RETRY_DELAY_MS = 15_000;

function isRetryableRandomFeedFailure(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const failure = error as { code?: unknown; status?: unknown };
  if (typeof failure.status === 'number') {
    return failure.status === 429 || failure.status >= 500;
  }
  return failure.code === 'NETWORK_ERROR' || failure.code === 'TIMEOUT';
}

export interface CatalogueGrowthResult {
  /** Random titles that were not already in the catalogue and got a metrics fetch. */
  attempted: number;
  /** Titles that turned into a persisted (new or refreshed-in-place) Card row. */
  created: number;
  durationMs: number;
}

/**
 * Mint up to `targetNew` fresh cards, stopping early once `budgetMs` of
 * wall time has passed. The caller sets `budgetMs` comfortably under the
 * route's `maxDuration` so a slow Wikimedia response never trips the
 * platform's hard timeout mid-request.
 *
 * A stalled upstream (random-title fetch failing repeatedly) ends the run
 * instead of spinning for the rest of the budget.
 */
export async function growCatalogue(
  targetNew: number,
  budgetMs: number,
): Promise<CatalogueGrowthResult> {
  const startedAt = Date.now();
  let attempted = 0;
  let created = 0;
  let randomFeedRetries = 0;
  const seenThisRun = new Set<string>();

  while (created < targetNew && Date.now() - startedAt < budgetMs) {
    // Constant SQL with no interpolated values.
    const space = await prisma.$queryRawUnsafe<{ bytes: number }[]>(CATALOGUE_GROWTH_BYTES_SQL);
    if (!hasCatalogueStorageHeadroom(Number(space[0]?.bytes), RANDOM_TITLES_PER_FETCH)) break;
    let titles: string[];
    try {
      titles = await fetchRandomTitles(RANDOM_TITLES_PER_FETCH);
      randomFeedRetries = 0;
    } catch (error) {
      if (
        !isRetryableRandomFeedFailure(error) ||
        randomFeedRetries >= RANDOM_FEED_RETRIES ||
        Date.now() - startedAt + RANDOM_FEED_RETRY_DELAY_MS >= budgetMs
      ) {
        break;
      }
      randomFeedRetries += 1;
      await new Promise((resolve) => setTimeout(resolve, RANDOM_FEED_RETRY_DELAY_MS));
      continue;
    }

    const candidates = titles.filter((title) => !seenThisRun.has(title));
    if (candidates.length === 0) continue;
    candidates.forEach((title) => seenThisRun.add(title));

    const existing = await prisma.card.findMany({
      where: { wikiTitle: { in: candidates } },
      select: { wikiTitle: true },
    });
    const existingTitles = new Set(existing.map((row) => row.wikiTitle));
    const fresh = candidates.filter((title) => !existingTitles.has(title));
    if (fresh.length === 0) continue;

    attempted += fresh.length;
    const profiles = await getCardProfiles(fresh);
    for (const profile of profiles) {
      if (!profile) continue;
      if (created >= targetNew) break;
      try {
        await persistProfile(profile);
        created += 1;
      } catch {
        // One bad article (constraint violation, transient DB error) never
        // halts the run; the next random batch picks up the slack.
      }
    }
  }

  return { attempted, created, durationMs: Date.now() - startedAt };
}
