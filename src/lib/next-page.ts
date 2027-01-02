/**
 * A list with its next page added. Pages are read by position, so a row that moved between the two
 * reads comes twice: it is shown once, in its first place.
 */
export function withNextPage<T>(shown: T[], page: T[], idOf: (row: T) => string): T[] {
  const known = new Set(shown.map(idOf));
  return [
    ...shown,
    ...page.filter((row) => {
      const id = idOf(row);
      return !known.has(id) && known.add(id);
    }),
  ];
}
