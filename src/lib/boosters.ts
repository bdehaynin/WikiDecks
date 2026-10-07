/**
 * lib/boosters.ts
 * ---------------------------------------------------------------------------
 * Free-booster stockpile math: 1 pack every 10 minutes, capped at 10.
 *
 * Pure module — no I/O. The database stores the last reconciled count plus
 * an anchor timestamp; this file derives the live count from elapsed time,
 * so no cron job is needed: every read reconciles. The open-free route
 * persists the reconciled state inside the same transaction that spends a
 * pack, with optimistic concurrency on the stored counter.
 */

/** One booster accrues per this many milliseconds. */
export const BOOSTER_REFILL_MS = 10 * 60 * 1000;

/** Stockpile ceiling. Accrual past the cap is discarded, not banked. */
export const BOOSTER_CAP = 10;

export interface BoosterState {
  /** Spendable packs right now. */
  available: number;
  /** Anchor the next reconciliation should measure from. */
  lastRefillAt: Date;
  /** Milliseconds until the next pack accrues (0 when at cap). */
  nextRefillInMs: number;
}

/**
 * Reconcile the stockpile at `now`.
 *
 * Full periods since the anchor convert to packs (capped); the leftover
 * fraction carries forward by advancing the anchor, so time is never lost
 * or double-counted. A null anchor (never reconciled) starts the clock now
 * with whatever is stored — new accounts begin empty and earn their first
 * pack after one period.
 */
export function computeBoosters(
  stored: number,
  lastRefillAt: Date | string | null | undefined,
  now: number = Date.now(),
): BoosterState {
  const base = Math.max(0, Math.floor(stored));
  if (lastRefillAt === null || lastRefillAt === undefined) {
    return {
      available: Math.min(base, BOOSTER_CAP),
      lastRefillAt: new Date(now),
      nextRefillInMs: BOOSTER_REFILL_MS,
    };
  }

  const anchor =
    lastRefillAt instanceof Date ? lastRefillAt.getTime() : new Date(lastRefillAt).getTime();
  if (Number.isNaN(anchor) || anchor > now) {
    return {
      available: Math.min(base, BOOSTER_CAP),
      lastRefillAt: new Date(now),
      nextRefillInMs: BOOSTER_REFILL_MS,
    };
  }

  const elapsed = now - anchor;
  const periods = Math.floor(elapsed / BOOSTER_REFILL_MS);
  const available = Math.min(base + periods, BOOSTER_CAP);
  // Advance by whole periods only: the remainder stays on the clock.
  const advanced = new Date(anchor + periods * BOOSTER_REFILL_MS);

  if (available >= BOOSTER_CAP) {
    // At cap the clock parks: banking "would-have-accrued" time would
    // instantly refill after one spend, defeating the cap.
    return { available, lastRefillAt: new Date(now), nextRefillInMs: 0 };
  }
  return {
    available,
    lastRefillAt: advanced,
    nextRefillInMs: BOOSTER_REFILL_MS - (elapsed % BOOSTER_REFILL_MS),
  };
}
