/**
 * lib/collection-set-filters.ts
 * ---------------------------------------------------------------------------
 * Filters and sort for the category collection lists (`/catalog/sets` and
 * `/collection/sets`). Pure functions, so the page, its address and the
 * tests all read the same rules.
 */

import { typedText } from '@/lib/search-text';

export const SET_SIZES = ['Medium', 'Large', 'Apex'] as const;
export type SetSize = (typeof SET_SIZES)[number];

export const SET_PROGRESS = ['not-started', 'in-progress', 'ready', 'complete'] as const;
export type SetProgress = (typeof SET_PROGRESS)[number];

export const SET_PROGRESS_LABELS: Record<SetProgress, string> = {
  'not-started': 'Not started',
  'in-progress': 'In progress',
  ready: 'Ready to claim',
  complete: 'Completed',
};

export const SET_SORTS = [
  'recommended',
  'name',
  'progress',
  'smallest',
  'largest',
  'reward',
] as const;
export type SetSort = (typeof SET_SORTS)[number];

export const SET_SORT_LABELS: Record<SetSort, string> = {
  recommended: 'Recommended',
  name: 'Name A to Z',
  progress: 'Most complete',
  smallest: 'Fewest cards',
  largest: 'Most cards',
  reward: 'Biggest reward',
};

/** Sorts that only mean something once progress is known (signed in). */
export const PROGRESS_SORTS: readonly SetSort[] = ['progress'];

export interface SetFilterState {
  search: string;
  theme: string | null;
  size: SetSize | null;
  progress: SetProgress | null;
  sort: SetSort;
}

export const DEFAULT_SET_FILTERS: SetFilterState = {
  search: '',
  theme: null,
  size: null,
  progress: null,
  sort: 'recommended',
};

/** The fields a collection needs to be filtered and sorted. */
export interface FilterableSet {
  category: string;
  description: string;
  theme: string;
  difficultyTier: string;
  owned: number;
  total: number;
  percent: number;
  complete: boolean;
  claimed: boolean;
  reward: number;
}

export function setProgressOf(set: FilterableSet): SetProgress {
  if (set.complete) return set.claimed ? 'complete' : 'ready';
  return set.owned > 0 ? 'in-progress' : 'not-started';
}

function oneOf<T extends string>(values: readonly T[], raw: string | null): T | null {
  return raw && (values as readonly string[]).includes(raw) ? (raw as T) : null;
}

/** Read the filters from the address; unknown values fall back to defaults. */
export function parseSetFilters(params: URLSearchParams): SetFilterState {
  const theme = params.get('theme')?.trim() ?? '';
  return {
    search: (params.get('q') ?? '').slice(0, 80),
    theme: theme ? theme.slice(0, 80) : null,
    size: oneOf(SET_SIZES, params.get('size')),
    progress: oneOf(SET_PROGRESS, params.get('progress')),
    sort: oneOf(SET_SORTS, params.get('sort')) ?? 'recommended',
  };
}

/**
 * Write the filters into `params`, leaving any other key (the open
 * collection's `category`) alone. Defaults are left out so a plain visit
 * keeps a plain address.
 */
export function writeSetFilters(params: URLSearchParams, state: SetFilterState): URLSearchParams {
  const next = new URLSearchParams(params);
  const entries: Array<[string, string | null]> = [
    ['q', state.search.trim() || null],
    ['theme', state.theme],
    ['size', state.size],
    ['progress', state.progress],
    ['sort', state.sort === 'recommended' ? null : state.sort],
  ];
  for (const [key, value] of entries) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return next;
}

export function countActiveSetFilters(state: SetFilterState): number {
  return [state.search.trim(), state.theme, state.size, state.progress].filter(Boolean).length;
}

/** Themes present in the list, alphabetically. */
export function setThemes(sets: readonly FilterableSet[]): string[] {
  return [...new Set(sets.map((set) => set.theme).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
}

const SIZE_ORDER: Record<string, number> = { Medium: 0, Large: 1, Apex: 2 };

/**
 * Apply the filters, then the sort. "Recommended" keeps the server's order
 * (sets ready to claim first, then the most advanced), which is also the
 * only order a visitor sees for progress-based sorts.
 */
export function filterAndSortSets<T extends FilterableSet>(
  sets: readonly T[],
  state: SetFilterState,
  options: { signedIn: boolean } = { signedIn: true },
): T[] {
  const query = typedText(state.search).toLocaleLowerCase();
  const filtered = sets.filter(
    (set) =>
      (!query ||
        set.category.toLocaleLowerCase().includes(query) ||
        set.description.toLocaleLowerCase().includes(query)) &&
      (!state.theme || set.theme === state.theme) &&
      (!state.size || set.difficultyTier === state.size) &&
      (!options.signedIn || !state.progress || setProgressOf(set) === state.progress),
  );

  const sort =
    !options.signedIn && PROGRESS_SORTS.includes(state.sort) ? 'recommended' : state.sort;
  const byName = (a: T, b: T) => a.category.localeCompare(b.category);
  switch (sort) {
    case 'name':
      return filtered.sort(byName);
    case 'progress':
      return filtered.sort((a, b) => b.percent - a.percent || b.owned - a.owned || byName(a, b));
    case 'smallest':
      return filtered.sort(
        (a, b) =>
          a.total - b.total ||
          (SIZE_ORDER[a.difficultyTier] ?? 0) - (SIZE_ORDER[b.difficultyTier] ?? 0) ||
          byName(a, b),
      );
    case 'largest':
      return filtered.sort(
        (a, b) =>
          b.total - a.total ||
          (SIZE_ORDER[b.difficultyTier] ?? 0) - (SIZE_ORDER[a.difficultyTier] ?? 0) ||
          byName(a, b),
      );
    case 'reward':
      return filtered.sort((a, b) => b.reward - a.reward || byName(a, b));
    default:
      return filtered;
  }
}
