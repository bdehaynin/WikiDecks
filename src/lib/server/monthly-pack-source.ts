import { unstable_cache } from 'next/cache';
import { z } from 'zod';
import { afterResponse } from '@/lib/server/after-response';
import { fetchMediaWikiJson } from '@/lib/wikipedia';
import type { MonthlyEdition } from '@/lib/packs/monthly';

const responseSchema = z.object({
  query: z.object({
    logevents: z.array(
      z.object({
        ns: z.number(),
        // Missing when an admin has hidden the log entry.
        title: z.string().optional(),
        timestamp: z.string(),
      }),
    ),
  }),
});

/**
 * Places in the month each draw reads from. Two, not one: a single author can add a hundred
 * articles on one subject in an evening. Our Wikipedia requests go one after the other and each
 * of these takes seconds, so one more is read after the answer, ready for a later pack.
 */
export const MONTHLY_SAMPLE_POINTS = 2;
export const MONTHLY_TITLES_PER_POINT = 500;

const HOUR_MS = 60 * 60 * 1000;

/**
 * Hours between two places a draw may start from. 500 new articles take Wikipedia about this long,
 * so the places together still reach nearly the whole month, and few enough of them exist
 * (about 48 a month) for packs to find them already read.
 */
export const MONTHLY_POINT_HOURS = 15;
const KEPT_SECONDS = 30 * 86_400;

/** Titles created just before `point`. A finished month's log no longer changes, so it is kept. */
function readTitles(edition: MonthlyEdition, point: number): Promise<string[]> {
  const start = Date.parse(edition.start);
  const end = Date.parse(edition.end);
  return unstable_cache(
    async () => {
      const page = await fetchMediaWikiJson(
        {
          list: 'logevents',
          letype: 'create',
          lenamespace: '0',
          leprop: 'title|timestamp',
          ledir: 'older',
          lestart: new Date(Math.min(point, end) - 1).toISOString(),
          leend: edition.start,
          lelimit: String(MONTHLY_TITLES_PER_POINT),
        },
        responseSchema,
      );
      return page.query.logevents.flatMap((event) => {
        const timestamp = Date.parse(event.timestamp);
        return event.ns === 0 && event.title && timestamp >= start && timestamp < end
          ? [event.title]
          : [];
      });
    },
    ['monthly-titles-v1', edition.start, String(point)],
    { revalidate: KEPT_SECONDS },
  )();
}

/**
 * New main-namespace articles from across a completed calendar month, as
 * candidates for one monthly booster.
 *
 * Reads Wikipedia's page-creation log, which is kept permanently. (The
 * recent-changes feed used before keeps only 30 days, so older editions came
 * back empty and the newest lost its first days.) Each draw samples the pages
 * created just before a few random places of the month, so a pack can hold
 * articles from any day rather than only the month's last few.
 */
export async function getMonthlyPackTitles(
  edition: MonthlyEdition,
  random: () => number = Math.random,
): Promise<string[]> {
  const start = Date.parse(edition.start);
  const end = Date.parse(edition.end);
  const places = Math.max(1, Math.ceil((end - start) / (MONTHLY_POINT_HOURS * HOUR_MS)));
  const chosen = new Set<number>();
  for (let attempt = 0; chosen.size <= MONTHLY_SAMPLE_POINTS && attempt < 50; attempt += 1) {
    chosen.add(start + (1 + Math.floor(random() * places)) * MONTHLY_POINT_HOURS * HOUR_MS);
  }
  const points = [...chosen];
  const read = (some: number[]) => Promise.all(some.map((point) => readTitles(edition, point)));
  const pages = await read(points.slice(0, MONTHLY_SAMPLE_POINTS));
  void afterResponse('monthly titles', () => read(points.slice(MONTHLY_SAMPLE_POINTS)));
  return [...new Set(pages.flat())];
}
