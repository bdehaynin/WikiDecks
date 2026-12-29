/**
 * lib/pro.ts
 * ---------------------------------------------------------------------------
 * WikiDecks PRO: tiers, limits and entitlement checks.
 *
 * Pure module - no I/O, no Stripe calls - so every rule here is unit-testable.
 * It answers exactly one question: "what may this player do?" All enforcement
 * lives in the routes; this file only computes the answer from stored state.
 *
 * ## Expiry matters
 *
 * A cancelled subscription keeps `subscriptionTier: "PRO"` with
 * `subscriptionExpiresAt` in the past until the period ends (that is how
 * Stripe works: cancel-at-period-end). Treating the tier string alone as
 * proof would grant perks to lapsed members, so every check goes through
 * `isProTier`, which requires a live period.
 *
 * ## Duels
 *
 * `dailyDuels` (3 FREE / 20 PRO per UTC day) caps the battle challenges a
 * player sends (`lib/server/wiki-battles.ts`). `dailyGroupBattles` caps group
 * battles hosted. Accepting or joining never counts.
 *
 * Wins against players run by the game score for the guild up to `dailyDuels`
 * a day too, but only the first `dailyPaidBotBattles` (3 FREE / 6 PRO) pay
 * coins: 20 paid ones a day gave PRO members more coins than anything they
 * could buy.
 */

export const SUBSCRIPTION_TIERS = ['FREE', 'PRO'] as const;

export type SubscriptionTier = (typeof SUBSCRIPTION_TIERS)[number];

export const PRO_TIER: SubscriptionTier = 'PRO';
export const FREE_TIER: SubscriptionTier = 'FREE';

/** PRO price, mirrored from the Stripe dashboard price. Single source: env. */
export const PRO_PRICE_USD_MONTHLY = 7.99;

export interface TierLimits {
  /** Minimum ms between free-pack claims. */
  freePackCooldownMs: number;
  /** Cards granted by each daily PRO pack claim. */
  proDailyPackSize: number;
  /**
   * Battle challenges a player may SEND per UTC day. Accepting a challenge
   * never counts.
   */
  dailyDuels: number;
  /** Battles against players run by the game that pay coins, per UTC day. */
  dailyPaidBotBattles: number;
  /** Group battles a player may HOST per UTC day. Joining never counts. */
  dailyGroupBattles: number;
  /** Maximum ACTIVE auction listings at once. */
  maxActiveAuctions: number;
}

export const TIER_LIMITS: Record<SubscriptionTier, TierLimits> = {
  FREE: {
    freePackCooldownMs: 10 * 60 * 1000,
    proDailyPackSize: 0,
    dailyDuels: 3,
    dailyPaidBotBattles: 3,
    dailyGroupBattles: 3,
    maxActiveAuctions: 5,
  },
  PRO: {
    freePackCooldownMs: 3 * 60 * 1000,
    proDailyPackSize: 15,
    dailyDuels: 20,
    dailyPaidBotBattles: 6,
    dailyGroupBattles: 10,
    maxActiveAuctions: 10,
  },
};

/** Length of the daily PRO pack window. */
export const PRO_DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * True only for a live PRO subscription.
 *
 * A null expiry is treated as active: it covers comped/provisional PRO rows
 * that never went through Stripe. Anything dated is compared against now.
 */
export function isProTier(
  tier: string | null | undefined,
  expiresAt: Date | string | null | undefined,
): boolean {
  if (tier !== PRO_TIER) return false;
  if (expiresAt === null || expiresAt === undefined) return true;
  const expiry = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  if (Number.isNaN(expiry.getTime())) return false;
  return expiry.getTime() > Date.now();
}

/** Limits for a tier string that may hold an unexpected value. */
export function limitsFor(tier: string | null | undefined): TierLimits {
  return TIER_LIMITS[tier === PRO_TIER ? PRO_TIER : FREE_TIER];
}

/** Limits for a user row carrying tier + expiry columns. */
export function limitsForUser(user: {
  subscriptionTier: string | null | undefined;
  subscriptionExpiresAt: Date | string | null | undefined;
}): TierLimits {
  return limitsFor(
    isProTier(user.subscriptionTier, user.subscriptionExpiresAt) ? PRO_TIER : FREE_TIER,
  );
}

/**
 * Milliseconds until `lastClaim` + `cooldownMs` passes. Zero or negative
 * means "claimable now". A null `lastClaim` means never claimed: also now.
 */
export function cooldownRemainingMs(
  lastClaim: Date | string | null | undefined,
  cooldownMs: number,
  now: number = Date.now(),
): number {
  if (lastClaim === null || lastClaim === undefined) return 0;
  const claimedAt = lastClaim instanceof Date ? lastClaim.getTime() : new Date(lastClaim).getTime();
  if (Number.isNaN(claimedAt)) return 0;
  return Math.max(0, claimedAt + cooldownMs - now);
}

/** True when a daily-gated action (PRO pack) may be claimed again. */
export function dailyClaimAvailable(
  lastClaim: Date | string | null | undefined,
  now: number = Date.now(),
): boolean {
  return cooldownRemainingMs(lastClaim, PRO_DAILY_WINDOW_MS, now) <= 0;
}
