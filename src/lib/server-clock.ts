/**
 * lib/server-clock.ts
 * ---------------------------------------------------------------------------
 * The time as the server sees it. Some devices run minutes fast or slow: with
 * their own clock a live lot looks closed, and a booster timer never agrees
 * with the server. Every API answer carries the server's time, which corrects
 * the countdowns that lead to an action.
 */

/** Below this the difference is only the answer's journey, not a wrong clock. */
const TOLERANCE_MS = 10_000;

let offset = 0;

/**
 * Compare an answer's `Date` header with this device's clock when it arrived: an answer asked for
 * early can wait several seconds for the page's code (see `early-session.ts`). One kept by Vercel's
 * network still carries the date it was made: `age` is how many seconds ago that was.
 */
export function noteServerDate(
  header: string | null | undefined,
  arrivedAt = Date.now(),
  age?: string | null,
): void {
  const time = (header ? Date.parse(header) : Number.NaN) + (Number(age) || 0) * 1000;
  if (Number.isNaN(time)) return;
  const difference = time - arrivedAt;
  offset = Math.abs(difference) < TOLERANCE_MS ? 0 : difference;
}

/** `Date.now()`, corrected for a device whose clock is wrong. */
export function serverNow(): number {
  return Date.now() + offset;
}
