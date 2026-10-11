/**
 * lib/rate-limit.ts
 * ---------------------------------------------------------------------------
 * In-memory sliding-window rate limiter for abuse-sensitive routes.
 *
 * Pure apart from the clock (injectable via `nowMs` for tests): each key
 * gets at most `limit` attempts per `windowMs`, and a rejected caller learns
 * how many seconds to wait. The store is a module-level `Map` deliberately -
 * this is per-process state, so a multi-instance deployment needs Redis (see
 * README > Known gaps). For a single Node process it is exact.
 */

export interface RateLimitDecision {
  allowed: boolean;
  /** Seconds until the oldest attempt in the window expires (0 when allowed). */
  retryAfterSeconds: number;
}

/** Upper bound on tracked keys: prevents unbounded growth under key spam. */
const MAX_KEYS = 5_000;

export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  attempt(key: string, nowMs: number = Date.now()): RateLimitDecision {
    const cutoff = nowMs - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((stamp) => stamp > cutoff);

    if (recent.length >= this.limit) {
      const oldest = Math.min(...recent);
      this.hits.set(key, recent);
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000)),
      };
    }

    recent.push(nowMs);
    this.hits.set(key, recent);
    if (this.hits.size > MAX_KEYS) {
      // Evict the oldest-inserted key: crude but bounded. `Map` iterates in
      // insertion order, so the first key is the eviction candidate.
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey !== undefined) this.hits.delete(oldestKey);
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

/** Registration abuse guard: 10 accounts per 10 minutes per IP. */
export const registerLimiter = new SlidingWindowLimiter(10, 10 * 60 * 1000);

/**
 * Credential-stuffing guards for sign-in: 20 attempts per 10 minutes per
 * IP (roomy enough for shared NAT, tight enough to blunt spraying) plus 10
 * attempts per 15 minutes per email (blunts targeted guessing even when the
 * attacker rotates addresses). Either ceiling denies the attempt.
 */
export const loginIpLimiter = new SlidingWindowLimiter(20, 10 * 60 * 1000);
export const loginEmailLimiter = new SlidingWindowLimiter(10, 15 * 60 * 1000);

/** Best-effort client identity for limiting: first forwarded address. */
export function clientIpFromHeaders(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return headers.get('x-real-ip')?.trim() || 'unknown';
}
