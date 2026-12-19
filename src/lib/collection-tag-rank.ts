/**
 * Orders copies by how many of `tags` they carry, most first. The sort is
 * stable, so copies with the same count keep the order the database gave.
 */
export function rankByTagMatches<T extends { tags: string[] }>(rows: T[], tags: string[]): T[] {
  const wanted = new Set(tags);
  const matches = (row: T) => row.tags.reduce((count, tag) => count + (wanted.has(tag) ? 1 : 0), 0);
  return rows
    .map((row, index) => ({ row, index, count: matches(row) }))
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .map((entry) => entry.row);
}
