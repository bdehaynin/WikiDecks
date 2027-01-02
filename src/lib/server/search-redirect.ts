/**
 * lib/server/search-redirect.ts
 * ---------------------------------------------------------------------------
 * Wikipedia sends many nicknames and common misspellings to the right article ("Einstien", "LOTR").
 * Asked once for each search, and kept for a month.
 */

import 'server-only';

import { unstable_cache } from 'next/cache';
import { z } from 'zod';
import { plainText } from '@/lib/search-text';
import { fetchMediaWikiJson } from '@/lib/wikipedia';
import { waitForWikipedia } from '@/lib/with-deadline';

/** A search never waits longer than this for it. The answer is still kept for the next one. */
const WAIT_MS = 700;

const move = z.array(z.object({ from: z.string(), to: z.string() })).optional();
const schema = z.object({
  query: z.object({
    normalized: move,
    redirects: move,
    pages: z
      .array(
        z.object({
          title: z.string(),
          missing: z.boolean().optional(),
          invalid: z.boolean().optional(),
          pageprops: z.record(z.string(), z.unknown()).optional(),
        }),
      )
      .optional(),
  }),
});

/** The article that Wikipedia opens for one of these spellings, when it has another title. */
export function redirectIn(answer: z.infer<typeof schema>, spellings: readonly string[]) {
  const { normalized = [], redirects = [], pages = [] } = answer.query;
  for (const spelling of spellings) {
    const name = normalized.find((one) => one.from === spelling)?.to ?? spelling;
    const target = redirects.find((one) => one.from === name)?.to;
    const page = pages.find((one) => one.title === target);
    // A page that lists the meanings of a word is no answer.
    if (!page || page.missing || page.pageprops?.disambiguation !== undefined) continue;
    if (plainText(page.title) !== plainText(spelling)) return page.title;
  }
  return null;
}

const ask = unstable_cache(
  async (typed: string): Promise<string | null> => {
    const capitals = typed.replace(/(^|\s)\p{L}/gu, (letter) => letter.toUpperCase());
    const spellings = [...new Set([typed, typed.toUpperCase(), capitals])];
    const answer = await fetchMediaWikiJson(
      { titles: spellings.join('|'), redirects: '1', prop: 'pageprops', ppprop: 'disambiguation' },
      schema,
    );
    return redirectIn(answer, spellings);
  },
  ['search-redirect-v1'],
  { revalidate: 30 * 24 * 60 * 60 },
);

/** The title of the article a search is another name for, or null. Never throws. */
export async function redirectOf(search: string): Promise<string | null> {
  const typed = search.toLowerCase();
  // Characters no title can have.
  if (!/[\p{L}\p{N}]/u.test(typed) || /[#<>[\]|{}_]/.test(typed) || typed.length > 100) return null;
  try {
    return await waitForWikipedia(() => ask(typed), WAIT_MS, null);
  } catch (error) {
    console.warn('[search-redirect] skipped:', error);
    return null;
  }
}
