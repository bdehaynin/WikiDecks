/**
 * lib/boosters.ts
 * ---------------------------------------------------------------------------
 * Free-booster stockpile math: 1 pack per period, capped at 10.
 *
 * Pure module - no I/O. The database stores the last reconciled count plus
 * an anchor timestamp; this file derives the live count from elapsed time,
 * so no cron job is needed: every read reconciles. The open-free route
 * persists the reconciled state inside the same transaction that spends a
 * pack, with optimistic concurrency on the stored counter.
 *
 * ## Tier-aware periods
 *
 * FREE players accrue 1 pack per 10 minutes, PRO players 1 per 3 minutes
 * (see `TIER_LIMITS.freePackCooldownMs`). The period is a parameter -
 * `BOOSTER_REFILL_MS` is just the FREE default - so routes pass the caller's
 * tier period and tests can use short clocks.
 */

/** One booster accrues per this many milliseconds (FREE tier default). */
export const BOOSTER_REFILL_MS = 10 * 60 * 1000;

/** Stockpile ceiling for every tier. Accrual past the cap is discarded. */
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
 * or double-counted. A null anchor (never reconciled) means the account has
 * never spent a pack, so it starts fully stocked at the cap, whatever is
 * stored - new accounts and legacy rows alike - and earns nothing further
 * until it spends below it.
 *
 * `refillMs` is the caller's tier period (`TIER_LIMITS.freePackCooldownMs`:
 * 10 minutes FREE, 3 minutes PRO). A tier change mid-clock simply re-measures
 * the same anchor on the new period - no stored migration needed.
 */
export function computeBoosters(
  stored: number,
  lastRefillAt: Date | string | null | undefined,
  now: number = Date.now(),
  refillMs: number = BOOSTER_REFILL_MS,
): BoosterState {
  const period =
    Number.isFinite(refillMs) && refillMs > 0 ? Math.floor(refillMs) : BOOSTER_REFILL_MS;
  const base = Math.max(0, Math.floor(stored));
  if (lastRefillAt === null || lastRefillAt === undefined) {
    // A missing anchor means the stockpile was never reconciled: every
    // spend writes one. That covers fresh signups (stored at the cap) and
    // legacy rows from before the stockpile existed (stored at 0, which
    // would otherwise strand the player at 0/10 on first visit). Both
    // start fully stocked, like a new account.
    return {
      available: BOOSTER_CAP,
      lastRefillAt: new Date(now),
      nextRefillInMs: 0,
    };
  }

  const anchor =
    lastRefillAt instanceof Date ? lastRefillAt.getTime() : new Date(lastRefillAt).getTime();
  if (Number.isNaN(anchor) || anchor > now) {
    return {
      available: Math.min(base, BOOSTER_CAP),
      lastRefillAt: new Date(now),
      nextRefillInMs: period,
    };
  }

  const elapsed = now - anchor;
  const periods = Math.floor(elapsed / period);
  const available = Math.min(base + periods, BOOSTER_CAP);
  // Advance by whole periods only: the remainder stays on the clock.
  const advanced = new Date(anchor + periods * period);

  if (available >= BOOSTER_CAP) {
    // At cap the clock parks: banking "would-have-accrued" time would
    // instantly refill after one spend, defeating the cap.
    return { available, lastRefillAt: new Date(now), nextRefillInMs: 0 };
  }
  return {
    available,
    lastRefillAt: advanced,
    nextRefillInMs: period - (elapsed % period),
  };
}
