/**
 * lib/server/board-cache.ts
 * ---------------------------------------------------------------------------
 * Rankings are the same for every viewer and read most of the player base, so
 * each server keeps its last answer for a short while.
 */

const boardCache = new Map<string, { at: number; ttlMs: number; value: Promise<unknown> }>();

/** Drops the cached boards (tests, or after a known large change). */
export function clearLeaderboardCache(): void {
  boardCache.clear();
}

/**
 * Reuse `compute()` for `ttlMs` under `key`. Concurrent callers share one
 * in-flight query, and a failed query is not cached.
 */
export function cachedBoard<T>(
  key: string,
  now: number,
  ttlMs: number,
  compute: () => Promise<T>,
): Promise<T> {
  const hit = boardCache.get(key);
  if (hit && now - hit.at < hit.ttlMs) return hit.value as Promise<T>;
  // Season and week keys roll over: drop stale entries rather than grow.
  for (const [stale, entry] of boardCache) {
    if (now - entry.at >= entry.ttlMs) boardCache.delete(stale);
  }
  const value = compute();
  const entry = { at: now, ttlMs, value };
  boardCache.set(key, entry);
  value.catch(() => {
    if (boardCache.get(key) === entry) boardCache.delete(key);
  });
  return value;
}
