import { useState } from 'react';

/**
 * The order of a list that can be searched: "Best match" while there is a search, and the list's own
 * order otherwise. Each is remembered, so clearing the search brings the list back as it was.
 */
export function useSearchSort<T extends string>(
  search: string,
  sort: T,
  setSort: (sort: T) => void,
  /** The order chosen for searches when the page was left. */
  kept: T | 'best' = 'best',
): {
  sort: T | 'best';
  setSort: (sort: T | 'best') => void;
  /** The order of searches, to keep with the page. */
  searchSort: T | 'best';
  /** To put before the list's own choices in the menu. */
  bestOption: ReadonlyArray<{ value: 'best'; label: string }>;
} {
  const [searchSort, setSearchSort] = useState<T | 'best'>(kept);
  const searching = search.trim() !== '';
  return {
    searchSort,
    sort: searching ? searchSort : sort,
    setSort: (next) => {
      if (searching) setSearchSort(next);
      else if (next !== 'best') setSort(next);
    },
    bestOption: searching ? [{ value: 'best', label: 'Best match' }] : [],
  };
}
