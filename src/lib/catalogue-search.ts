/**
 * A catalogue text search counts at most this many matches. An exact count of
 * a broad term ("the") would read most of a multi-million-card catalogue on
 * every keystroke of the search box; past the cap the UI shows "2,000+".
 */
export const SEARCH_COUNT_CAP = 2_000;

/**
 * Below three characters a trigram index cannot narrow a "contains" search,
 * so shorter queries match titles that start with them instead.
 */
export const MIN_CONTAINS_LENGTH = 3;

/** Skipping rows costs as much as reading them, so nobody pages past this many cards. */
export const MAX_CATALOGUE_OFFSET = 10_000;
