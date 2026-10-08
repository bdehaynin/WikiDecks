/**
 * lib/categories/popular.ts
 * ---------------------------------------------------------------------------
 * Single-category assignment: each card belongs to exactly one collection
 * set — its most popular non-maintenance Wikipedia category.
 *
 * Popularity is measured in pageviews aggregated across the category's
 * member articles *within our catalogue* (see `categoryPopularity`). That
 * keeps assignment offline and deterministic: no per-category API fan-out
 * at seed time, and re-seeds recompute identically from the same batch.
 *
 * Pure module — no I/O. The seed (`prisma/seed.ts`) and the sets builder
 * (`lib/server/collections.ts`) share these rules so stored
 * `Card.primaryCategory` values and live computation can never disagree.
 */

/**
 * Case-insensitive substrings marking administrative or maintenance
 * categories. These describe curation state (sourcing, dates, births),
 * not subject matter, so they must never become collection sets.
 */
export const MAINTENANCE_PATTERNS: readonly string[] = [
  'articles with',
  'cs1',
  'births',
  'deaths',
  'established in',
  'disestablished in',
  'use dmy dates',
  'use british english',
  'use american english',
  'commons category',
  'commons link',
  'webarchive',
  'all articles',
  'pages with',
  'pages using',
  'good articles',
  'featured articles',
  'spoken articles',
  'articles needing',
  'articles lacking',
  'wikipedia ',
];

/** True when a category name is administrative rather than topical. */
export function isMaintenanceCategory(category: string): boolean {
  const lower = category.toLowerCase();
  return MAINTENANCE_PATTERNS.some((pattern) => lower.includes(pattern));
}

/** One article's contribution to its categories' popularity. */
export interface CategoryMember {
  categories: readonly string[];
  pageviews: number;
}

/**
 * Aggregate pageviews per non-maintenance category across a batch of
 * articles. Negative or non-finite pageviews count as zero.
 */
export function categoryPopularity(members: readonly CategoryMember[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const member of members) {
    const views =
      typeof member.pageviews === 'number' &&
      Number.isFinite(member.pageviews) &&
      member.pageviews > 0
        ? member.pageviews
        : 0;
    for (const raw of member.categories) {
      const category = raw.trim();
      if (!category || isMaintenanceCategory(category)) continue;
      totals.set(category, (totals.get(category) ?? 0) + views);
    }
  }
  return totals;
}

/**
 * The card's primary category: its highest-popularity non-maintenance
 * category, or null when it has none (empty list, or maintenance-only).
 *
 * Ties break alphabetically so assignment is deterministic regardless of
 * input order.
 */
export function primaryCategoryFor(
  categories: readonly string[],
  popularity: ReadonlyMap<string, number>,
): string | null {
  let best: string | null = null;
  let bestViews = -1;
  for (const raw of categories) {
    const category = raw.trim();
    if (!category || isMaintenanceCategory(category)) continue;
    const views = popularity.get(category) ?? 0;
    if (views > bestViews || (views === bestViews && (best === null || category < best))) {
      best = category;
      bestViews = views;
    }
  }
  return best;
}
