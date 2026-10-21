import { z } from 'zod';
import { fetchMediaWikiJson } from '@/lib/wikipedia';
import type { MonthlyEdition } from '@/lib/packs/monthly';

const responseSchema = z.object({
  query: z.object({
    recentchanges: z.array(
      z.object({
        ns: z.number(),
        title: z.string(),
        timestamp: z.string(),
      }),
    ),
  }),
  continue: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});

const MAX_MONTHLY_CANDIDATES = 5_000;

/**
 * Enumerate new main-namespace pages created in a completed calendar month.
 * The first 5,000 pages are sufficient as a broad, cached draw pool; every
 * result still comes from the exact month interval in Wikimedia's source API.
 */
export async function getMonthlyPackTitles(edition: MonthlyEdition): Promise<string[]> {
  const titles = new Set<string>();
  let continuation: Record<string, string | number> | undefined;

  while (titles.size < MAX_MONTHLY_CANDIDATES) {
    const params: Record<string, string> = {
      list: 'recentchanges',
      rcprop: 'title|timestamp',
      rctype: 'new',
      rcnamespace: '0',
      rcstart: new Date(new Date(edition.end).getTime() - 1).toISOString(),
      rcend: edition.start,
      rcdir: 'older',
      rclimit: 'max',
    };
    if (continuation) {
      for (const [key, value] of Object.entries(continuation)) params[key] = String(value);
    }

    const result = await fetchMediaWikiJson(params, responseSchema);
    for (const change of result.query.recentchanges) {
      if (change.ns !== 0) continue;
      const timestamp = Date.parse(change.timestamp);
      if (
        Number.isFinite(timestamp) &&
        timestamp >= Date.parse(edition.start) &&
        timestamp < Date.parse(edition.end)
      ) {
        titles.add(change.title);
      }
      if (titles.size >= MAX_MONTHLY_CANDIDATES) break;
    }

    continuation = result.continue;
    if (!continuation || result.query.recentchanges.length === 0) break;
  }

  return [...titles];
}
