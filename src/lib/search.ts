/**
 * lib/search.ts
 * ---------------------------------------------------------------------------
 * Permissive card search: one query checks the title AND the article text.
 *
 * Pure module - no I/O. `cardMatchesQuery` is the contract the database
 * queries mirror (`contains` on title OR snippet, case-insensitive), so the
 * in-memory fallback path and the Postgres path agree by construction. Unit
 * tests pin this file; the routes are thin translations of it.
 */

export const SEARCH_MAX_LENGTH = 80;

/** Lowercase, trimmed, inner whitespace collapsed. */
export function normalizeQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, SEARCH_MAX_LENGTH);
}

/**
 * True when a card matches a raw query string.
 *
 * An empty query matches everything (it means "no filter", not "match
 * nothing"). Otherwise the normalised query must appear in the title, the
 * snippet, or across their boundary - so "bishop" finds both "Bishop" cards
 * and cards whose summary mentions one.
 */
export function cardMatchesQuery(
  title: string,
  snippet: string | null | undefined,
  query: string,
): boolean {
  const needle = normalizeQuery(query);
  if (!needle) return true;
  const haystack = normalizeQuery(`${title} ${snippet ?? ''}`);
  return haystack.includes(needle);
}
