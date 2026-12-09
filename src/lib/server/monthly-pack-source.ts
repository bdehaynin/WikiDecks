import { z } from 'zod';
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
 * Points in the month each draw samples from, and log entries read at each.
 * A creation-log request takes Wikipedia several seconds whatever its size,
 * so a draw makes a few large requests, all at once (Wikimedia allows three
 * in parallel), rather than many small ones.
 */
export const MONTHLY_SAMPLE_POINTS = 3;
export const MONTHLY_TITLES_PER_POINT = 500;

const HOUR_MS = 60 * 60 * 1000;

/**
 * New main-namespace articles from across a completed calendar month, as
 * candidates for one monthly booster.
 *
 * Reads Wikipedia's page-creation log, which is kept permanently. (The
 * recent-changes feed used before keeps only 30 days, so older editions came
 * back empty and the newest lost its first days.) Each draw samples the pages
 * created just before a few random hours of the month, so a pack can hold
 * articles from any day rather than only the month's last few. Hours are
 * whole, so repeated draws reuse cached log pages.
 */
export async function getMonthlyPackTitles(
  edition: MonthlyEdition,
  random: () => number = Math.random,
): Promise<string[]> {
  const start = Date.parse(edition.start);
  const end = Date.parse(edition.end);
  const hours = Math.max(1, Math.floor((end - start) / HOUR_MS));
  const points = new Set<number>();
  for (let attempt = 0; points.size < MONTHLY_SAMPLE_POINTS && attempt < 50; attempt += 1) {
    points.add(start + (1 + Math.floor(random() * hours)) * HOUR_MS);
  }

  const pages = await Promise.all(
    [...points].map((point) =>
      fetchMediaWikiJson(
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
      ),
    ),
  );

  const titles = new Set<string>();
  for (const page of pages) {
    for (const event of page.query.logevents) {
      const timestamp = Date.parse(event.timestamp);
      if (event.ns !== 0 || !event.title || !(timestamp >= start && timestamp < end)) continue;
      titles.add(event.title);
    }
  }
  return [...titles];
}
