/**
 * lib/wiki-resolve.ts
 * ---------------------------------------------------------------------------
 * On-demand card resolution: pure orchestration behind `getOrCreateWikiCard`.
 *
 * Decision logic with injected dependencies (no I/O of its own), so the
 * cache-hit / cache-miss / invalid-title contracts are unit-testable
 * without a database or network:
 *
 *   1. Normalise the input (`normalizeTitle`: underscores → spaces,
 *      first-letter capitalised). Empty → `invalid_title`.
 *   2. `findExisting`: a stored card with that title wins immediately —
 *      Wikipedia is never touched on a hit.
 *   3. Otherwise `fetchProfile` builds the card from live Wikimedia APIs
 *      (summary, pageviews, stats — see `getCardProfile`), and `persist`
 *      upserts it for every future hit.
 *
 * Upstream failures map to stable outcomes: unknown articles →
 * `not_found`, existing-but-uncardable articles (disambiguations, stubs,
 * excluded namespaces) → `ineligible`. Callers translate outcomes to HTTP;
 * nothing here knows about responses.
 *
 * Also home to the discover helpers: opensearch suggestion fetching and
 * parsing plus the fewer-than-5 gate that decides when the catalogue UI
 * offers the "mint it from Wikipedia" row.
 */

import {
  IneligibleArticleError,
  normalizeTitle,
  WikipediaNotFoundError,
  type CardProfile,
} from './wikipedia';

// ---------------------------------------------------------------------------
// Resolve orchestration
// ---------------------------------------------------------------------------

/** Whatever the caller stored (a `Card` row, a cache entry, a test double). */
export interface StoredWikiCard {
  id: string;
  wikiTitle: string;
}

export interface WikiResolveDeps {
  findExisting: (normalizedTitle: string) => Promise<StoredWikiCard | null>;
  fetchProfile: (normalizedTitle: string) => Promise<CardProfile>;
  persist: (profile: CardProfile) => Promise<StoredWikiCard>;
}

export type WikiResolveOutcome =
  | { status: 'cached'; card: StoredWikiCard }
  | { status: 'created'; card: StoredWikiCard }
  | { status: 'invalid_title' }
  | { status: 'not_found'; title: string }
  | { status: 'ineligible'; title: string; reason: string };

/**
 * Resolve one Wikipedia topic to a stored card, minting on miss.
 *
 * The canonical title can shift during fetch (redirects), so `persist`
 * upserts by the *profile's* canonical title — a retry after a rename
 * converges instead of duplicating.
 */
export async function resolveWikiCard(
  deps: WikiResolveDeps,
  titleOrSlug: unknown,
): Promise<WikiResolveOutcome> {
  const normalized = typeof titleOrSlug === 'string' ? normalizeTitle(titleOrSlug) : '';
  if (!normalized) return { status: 'invalid_title' };

  const existing = await deps.findExisting(normalized);
  if (existing) return { status: 'cached', card: existing };

  let profile: CardProfile;
  try {
    profile = await deps.fetchProfile(normalized);
  } catch (error) {
    if (error instanceof WikipediaNotFoundError) {
      return { status: 'not_found', title: normalized };
    }
    if (error instanceof IneligibleArticleError) {
      return { status: 'ineligible', title: normalized, reason: error.reason };
    }
    throw error;
  }

  const card = await deps.persist(profile);
  return { status: 'created', card };
}

// ---------------------------------------------------------------------------
// Discover (opensearch suggestions)
// ---------------------------------------------------------------------------

/** Suggestions offered per search while the catalogue runs thin. */
export const DISCOVER_SUGGESTION_LIMIT = 8;
/** Below this many local hits the UI offers the Wikipedia row. */
export const DISCOVER_RESULT_THRESHOLD = 5;

export interface WikiSuggestion {
  title: string;
  description: string;
  url: string;
}

/** Trimmed query of 2–100 chars, or null when there is nothing to suggest. */
export function parseDiscoverQuery(query: unknown): string | null {
  if (typeof query !== 'string') return null;
  const trimmed = query.trim().replace(/\s+/g, ' ');
  if (trimmed.length < 2 || trimmed.length > 100) return null;
  return trimmed;
}

/** True when local results are thin enough to offer the Wikipedia row. */
export function shouldSuggestDiscover(totalCount: number): boolean {
  return Number.isFinite(totalCount) && totalCount < DISCOVER_RESULT_THRESHOLD;
}

/** Opensearch endpoint for main-namespace title suggestions. */
export function openSearchUrl(query: string): string {
  const params = new URLSearchParams({
    action: 'opensearch',
    search: query,
    limit: String(DISCOVER_SUGGESTION_LIMIT),
    namespace: '0',
    format: 'json',
  });
  return `https://en.wikipedia.org/w/api.php?${params.toString()}`;
}

/**
 * Parse an opensearch response (`[query, titles[], descs[], urls[]]`).
 * Malformed payloads yield no suggestions, never an exception — a weird
 * upstream body must not fail the catalogue search it decorates.
 */
export function parseOpenSearchResponse(payload: unknown): WikiSuggestion[] {
  if (!Array.isArray(payload) || payload.length < 4) return [];
  const [, titles, descriptions, urls] = payload;
  if (!Array.isArray(titles) || !Array.isArray(descriptions) || !Array.isArray(urls)) {
    return [];
  }
  const suggestions: WikiSuggestion[] = [];
  for (let i = 0; i < titles.length && suggestions.length < DISCOVER_SUGGESTION_LIMIT; i += 1) {
    const title = titles[i];
    if (typeof title !== 'string' || title.trim() === '') continue;
    const description = descriptions[i];
    const url = urls[i];
    suggestions.push({
      title: title.trim(),
      description: typeof description === 'string' ? description : '',
      url: typeof url === 'string' ? url : '',
    });
  }
  return suggestions;
}

export type FetchLike = (input: string) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

/**
 * Live title suggestions for a query. Upstream failures degrade to an
 * empty list (the catalogue results stand alone) — only programming
 * errors in `fetchFn` itself propagate.
 */
export async function searchWikipediaTitles(
  query: string,
  fetchFn: FetchLike = fetch as FetchLike,
): Promise<WikiSuggestion[]> {
  const response = await fetchFn(openSearchUrl(query));
  if (!response.ok) return [];
  try {
    return parseOpenSearchResponse(await response.json());
  } catch {
    return [];
  }
}
