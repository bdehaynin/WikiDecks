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
