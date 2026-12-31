/**
 * lib/server/board-cache.ts
 * ---------------------------------------------------------------------------
 * Rankings are the same for every viewer and read most of the player base, so
 * each server keeps its last answer for a short while.
 */

/**
 * Headers for an answer that is the same for everyone: Vercel's network, close to the player,
 * keeps it for `seconds`, so it costs no server time and no trip to the database.
 */
export function sameForEveryone(seconds: number): { headers: { 'Cache-Control': string } } {
  return { headers: { 'Cache-Control': `public, max-age=0, s-maxage=${seconds}` } };
}

const boardCache = new Map<string, { at: number; ttlMs: number; value: Promise<unknown> }>();

/** Drops the cached boards (tests, or after a known large change). */
export function clearLeaderboardCache(): void {
  boardCache.clear();
}

/** Below this a board is cheap, and stays as fresh as it asked to be. */
const SLOW_MS = 1_000;
/** The longest a slow board is kept. */
const KEPT_AT_MOST_MS = 60 * 60_000;

/**
 * Reuse `compute()` for `ttlMs` under `key`, or for 60 times as long as it took when it is
 * slow: rankings that read every copy take 3 s at 20,000 players, and asked again every minute
 * by each server they would keep the database busy all day. Concurrent callers share one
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
  const began = performance.now();
  const value = compute();
  const entry = { at: now, ttlMs, value };
  boardCache.set(key, entry);
  value.then(
    () => {
      const took = performance.now() - began;
      if (took >= SLOW_MS) entry.ttlMs = Math.max(ttlMs, Math.min(KEPT_AT_MOST_MS, 60 * took));
    },
    () => {
      if (boardCache.get(key) === entry) boardCache.delete(key);
    },
  );
  return value;
}
