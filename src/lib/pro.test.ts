/**
 * lib/pro.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for PRO entitlement logic.
 *
 * The property under test is that lapsed subscriptions grant nothing: every
 * enforcement point in the app funnels through `isProTier`, so an expiry bug
 * here would silently give away (or wrongly revoke) paid perks.
 */

import { describe, expect, it } from 'vitest';

import {
  cooldownRemainingMs,
  dailyClaimAvailable,
  FREE_TIER,
  isProTier,
  limitsFor,
  limitsForUser,
  PRO_DAILY_WINDOW_MS,
  PRO_TIER,
  TIER_LIMITS,
} from './pro';

const FUTURE = new Date(Date.now() + 30 * 86_400_000);
const PAST = new Date(Date.now() - 86_400_000);

describe('isProTier', () => {
  it('accepts a live PRO subscription', () => {
    expect(isProTier('PRO', FUTURE)).toBe(true);
    expect(isProTier('PRO', FUTURE.toISOString())).toBe(true);
  });

  it('rejects an expired PRO subscription', () => {
    expect(isProTier('PRO', PAST)).toBe(false);
    expect(isProTier('PRO', PAST.toISOString())).toBe(false);
  });

  it('treats a null expiry as a non-expiring grant', () => {
    expect(isProTier('PRO', null)).toBe(true);
    expect(isProTier('PRO', undefined)).toBe(true);
  });

  it('rejects non-PRO tiers regardless of expiry', () => {
    expect(isProTier('FREE', FUTURE)).toBe(false);
    expect(isProTier('FREE', null)).toBe(false);
    expect(isProTier(null, FUTURE)).toBe(false);
    expect(isProTier(undefined, null)).toBe(false);
  });

  it('rejects unknown tier strings instead of crashing', () => {
    expect(isProTier('GOLD', FUTURE)).toBe(false);
    expect(isProTier('', null)).toBe(false);
  });

  it('rejects unparseable expiry dates', () => {
    expect(isProTier('PRO', 'not-a-date')).toBe(false);
    expect(isProTier('PRO', new Date(NaN))).toBe(false);
  });
});

describe('limits', () => {
  it('gives PRO strictly better limits on every axis', () => {
    const free = TIER_LIMITS[FREE_TIER];
    const pro = TIER_LIMITS[PRO_TIER];
    expect(pro.freePackCooldownMs).toBeLessThan(free.freePackCooldownMs);
    expect(pro.proDailyPackSize).toBeGreaterThan(free.proDailyPackSize);
    expect(pro.dailyDuels).toBeGreaterThan(free.dailyDuels);
    expect(pro.maxActiveAuctions).toBeGreaterThan(free.maxActiveAuctions);
  });

  it('pins the advertised numbers', () => {
    expect(TIER_LIMITS.FREE.freePackCooldownMs).toBe(10 * 60 * 1000);
    expect(TIER_LIMITS.PRO.freePackCooldownMs).toBe(3 * 60 * 1000);
    expect(TIER_LIMITS.PRO.proDailyPackSize).toBe(15);
    expect(TIER_LIMITS.FREE.dailyDuels).toBe(3);
    expect(TIER_LIMITS.PRO.dailyDuels).toBe(20);
    expect(TIER_LIMITS.FREE.dailyPaidBotBattles).toBe(3);
    expect(TIER_LIMITS.PRO.dailyPaidBotBattles).toBe(6);
    expect(TIER_LIMITS.FREE.dailyGroupBattles).toBe(3);
    expect(TIER_LIMITS.PRO.dailyGroupBattles).toBe(10);
    expect(TIER_LIMITS.FREE.maxActiveAuctions).toBe(5);
    expect(TIER_LIMITS.PRO.maxActiveAuctions).toBe(10);
  });

  it('falls back to FREE limits for unknown tiers', () => {
    expect(limitsFor('GOLD')).toEqual(limitsFor(FREE_TIER));
    expect(limitsFor(null)).toEqual(limitsFor(FREE_TIER));
  });

  it('derives user limits from tier plus expiry', () => {
    expect(limitsForUser({ subscriptionTier: 'PRO', subscriptionExpiresAt: FUTURE })).toEqual(
      TIER_LIMITS.PRO,
    );
    expect(limitsForUser({ subscriptionTier: 'PRO', subscriptionExpiresAt: PAST })).toEqual(
      TIER_LIMITS.FREE,
    );
    expect(limitsForUser({ subscriptionTier: 'FREE', subscriptionExpiresAt: null })).toEqual(
      TIER_LIMITS.FREE,
    );
  });
});

describe('cooldownRemainingMs', () => {
  const now = 1_000_000_000;
  const cooldown = 600_000;

  it('returns 0 when never claimed', () => {
    expect(cooldownRemainingMs(null, cooldown, now)).toBe(0);
    expect(cooldownRemainingMs(undefined, cooldown, now)).toBe(0);
  });

  it('returns the remaining wait inside the window', () => {
    expect(cooldownRemainingMs(new Date(now - 100_000), cooldown, now)).toBe(500_000);
  });

  it('returns 0 once the window has passed', () => {
    expect(cooldownRemainingMs(new Date(now - cooldown), cooldown, now)).toBe(0);
    expect(cooldownRemainingMs(new Date(now - cooldown - 1), cooldown, now)).toBe(0);
  });

  it('treats garbage timestamps as claimable', () => {
    expect(cooldownRemainingMs('garbage', cooldown, now)).toBe(0);
  });
});

describe('dailyClaimAvailable', () => {
  const now = 1_000_000_000;

  it('allows a first claim and blocks a same-day repeat', () => {
    expect(dailyClaimAvailable(null, now)).toBe(true);
    expect(dailyClaimAvailable(new Date(now - 3_600_000), now)).toBe(false);
    expect(dailyClaimAvailable(new Date(now - PRO_DAILY_WINDOW_MS), now)).toBe(true);
    expect(dailyClaimAvailable(new Date(now - PRO_DAILY_WINDOW_MS - 1), now)).toBe(true);
  });
});
