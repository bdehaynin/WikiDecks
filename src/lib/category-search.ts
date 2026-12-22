/**
 * lib/category-search.ts
 * ---------------------------------------------------------------------------
 * Matching for the type-to-find category filter. A collection can hold
 * hundreds of narrow Wikipedia categories ("21st-century Indian sportsmen"),
 * so the player types a word and either filters by every category containing
 * it or picks one of the few suggestions.
 *
 * Pure module, no I/O.
 */

export interface CategoryOption {
  name: string;
  /** Copies the player owns in this category. */
  count: number;
}

/** The applied filter: one category, or every category containing a text. */
export type CategoryChoice = { kind: 'exact' | 'contains'; value: string };

/** Most suggestions shown at once; the rest is reached by typing more. */
export const CATEGORY_SUGGESTION_LIMIT = 8;

/** Categories containing `query` (all of them when empty), largest first. */
export function matchCategories(
  options: readonly CategoryOption[],
  query: string,
): CategoryOption[] {
  const needle = query.trim().toLowerCase();
  return options
    .filter((option) => option.name.toLowerCase().includes(needle))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
