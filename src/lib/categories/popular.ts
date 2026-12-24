import { CURATED_COLLECTION_SET_TITLE_KEYS } from './curated-sets';

/**
 * lib/categories/popular.ts
 * ---------------------------------------------------------------------------
 * Topic-category helpers. Collection sets use each card's direct, relevant
 * Wikipedia categories as independent memberships; they do not roll cards
 * into parent categories. `primaryCategoryFor` remains for features that
 * need one preferred category.
 *
 * Popularity is measured in pageviews aggregated across the category's
 * member articles *within our catalogue* (see `categoryPopularity`). That
 * keeps assignment offline and deterministic: no per-category API fan-out
 * at seed time, and re-seeds recompute identically from the same batch.
 *
 * Pure module - no I/O. The seed and runtime set builder share these rules
 * so administrative categories do not become collectible sets.
 */

/**
 * What marks an administrative or maintenance category: curation state
 * (sourcing, dates, births), not subject matter. Whole words only, or "Football
 * players" would match "all " and "House plants" "use ". One pattern for the code
 * and for PostgreSQL (`~*`), so only syntax both read the same way: no \b, no \w.
 */
const MAINTENANCE_SOURCES: readonly string[] = [
  '(^| )articles( |$)',
  '(^| )pages( |$)',
  '^all .*(disputes|statements|cleanup|verification|templates|lists)( |$)',
  '^use (dmy|mdy|list-defined|shortened|.*(dates|english|spelling)( |$))',
  '^cs1',
  '(^| )births( |$)',
  '(^| )deaths( |$)',
  '(^| )(dis)?established in( |$)',
  '^commons (category|link)',
  'wikidata',
  'wikipedia( |$)',
  '^biography with signature',
  '^official website',
  '^short description',
  '^(year|date|place) of (birth|death) ',
  '^living people',
  '^source attribution',
  '^free-content attribution',
  '^nrisref',
  'potentially dated statements',
  '(^| )templates?([ :]|$)',
  '^deprecated ',
  '^(webarchive|harv and sfn|cite |citation overkill|subscription required)',
  '^(incomplete|dynamic|featured) .*lists?( |$)',
  '^lists (of coordinates|with |of lists )',
  '^geographic coordinate lists',
  '^(accuracy|neutrality|npov) disputes',
  '^data missing from',
  '^untranslated ',
  '^(album|single) chart ',
  '^certification (table|cite) ',
  '^track listings with ',
  '^episode lists? (using|with) ',
  '^taxo(nbars?|box) ',
  '(^| )infobox(es)?( |$)',
  '^(chembox|drugboxes|sidebars) ',
  '^(chemicals using indexlabels|multiple chemicals )',
  '^drugs (with (no|non-standard) legal|missing an|not assigned an) ',
  '^flora without expected ',
  '^languages with(out| neither) .*(code|iso)',
  '^(elections using electoral votes|long stubs with |location maps with |mapframe)',
  '^(s-aft|s-bef|s-ttl): ',
  ' with (imslp links|missing cover|long url)$',
  ' needing confirmation$',
  ' (tracking category|microformats?)( |$)',
  ' isbn errors$',
  '^united states-centric$',
];

/** For PostgreSQL's `~*` operator. */
export const MAINTENANCE_CATEGORY_PATTERN = MAINTENANCE_SOURCES.map((source) => `(${source})`).join(
  '|',
);

const MAINTENANCE_CATEGORY = new RegExp(MAINTENANCE_CATEGORY_PATTERN, 'i');

/** Sets need enough cards to make completing one a meaningful hunt. */
export const MIN_COLLECTION_SET_SIZE = 20;

/** Identity-based categories are not collectible set themes. */
export const EXCLUDED_COLLECTION_SET_PATTERNS: readonly RegExp[] = [
  /\bjews?\b/i,
  /\bjewish people\b/i,
  /\b(?:christians?|muslims?|hindus?|buddhists?|sikhs?|catholics?|protestants?|mormons?|jains?|taoists?|atheists?|agnostics?)\b/i,
  /\bpeople of .+ descent\b/i,
  /\bethnic groups?\b/i,
  /\bethnic minorities\b/i,
];

/** True when a category name is administrative rather than topical. */
export function isMaintenanceCategory(category: string): boolean {
  return MAINTENANCE_CATEGORY.test(category.trim());
}

/**
 * True when a category reads as a subject a player would pick from a list:
 * not empty, not Wikipedia housekeeping and not a stub marker.
 */
export function isTopicalCategory(category: string): boolean {
  const trimmed = category.trim();
  return trimmed !== '' && !isMaintenanceCategory(trimmed) && !/\bstubs?\b/i.test(trimmed);
}

/** Keep sets focused on topical interests, not identity groups. */
export function isCollectionSetCategory(category: string): boolean {
  const normalized = category.trim().toLocaleLowerCase('en');
  return CURATED_COLLECTION_SET_TITLE_KEYS.has(normalized);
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
