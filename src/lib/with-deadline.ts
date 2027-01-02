/**
 * The promise's value, or `fallback` once `ms` have passed. For extras that
 * come from an outside service (a bonus, a badge): a slow Wikipedia must not
 * hold up the player's action. The work itself goes on, so caches still fill.
 */
export async function withDeadline<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** After this many waits in a row that ran out, Wikipedia is left alone for a while. */
const MISSES_BEFORE_REST = 2;
const REST_MS = 30_000;
let misses = 0;
let restUntil = 0;

/** Test hook: forget what was seen. */
export function resetWikipediaWaits(): void {
  misses = 0;
  restUntil = 0;
}

/**
 * `withDeadline` for what a player's request asks of Wikipedia. When Wikipedia stops answering,
 * the first ones wait their time; the next are answered at once with `fallback`, without adding to
 * the line of requests. One is let through every 30 seconds to see whether it is back.
 */
export async function waitForWikipedia<T>(
  work: () => Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  if (Date.now() < restUntil) return fallback;
  let answered = false;
  const value = await withDeadline(
    work().finally(() => (answered = true)),
    ms,
    fallback,
  );
  if (answered) misses = 0;
  else if ((misses += 1) >= MISSES_BEFORE_REST) restUntil = Date.now() + REST_MS;
  return value;
}
