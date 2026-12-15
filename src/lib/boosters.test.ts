/**
 * lib/boosters.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the free-booster stockpile math.
 *
 * Pure accrual: full 10-minute periods since the anchor convert to packs up
 * to the cap of 10, leftovers carry forward, and the clock parks at cap.
 */

import { describe, expect, it } from 'vitest';

import { BOOSTER_CAP, BOOSTER_REFILL_MS, computeBoosters } from './boosters';

const MIN = 60_000;
const T0 = Date.UTC(2026, 9, 7, 12);

describe('computeBoosters', () => {
  it('accrues one pack per full period', () => {
    const state = computeBoosters(0, new Date(T0), T0 + 25 * MIN);
    expect(state.available).toBe(2);
    // 5 minutes of the third period carry forward.
    expect(state.nextRefillInMs).toBe(5 * MIN);
    expect(state.lastRefillAt.getTime()).toBe(T0 + 20 * MIN);
  });

  it('accrues nothing before a full period elapses', () => {
    const state = computeBoosters(3, new Date(T0), T0 + 9 * MIN + 999);
    expect(state.available).toBe(3);
    // 9:00.999 into a 10:00 period: 59.001s left.
    expect(state.nextRefillInMs).toBe(59_001);
  });

  it('caps at ten and parks the clock', () => {
    const state = computeBoosters(9, new Date(T0), T0 + 60 * MIN);
    expect(state.available).toBe(BOOSTER_CAP);
    expect(state.nextRefillInMs).toBe(0);
    // Parked at now: spending one pack restarts exactly one period.
    const afterSpend = computeBoosters(state.available - 1, state.lastRefillAt, T0 + 60 * MIN);
    expect(afterSpend.available).toBe(9);
    expect(afterSpend.nextRefillInMs).toBe(BOOSTER_REFILL_MS);
  });

  it('ticks below the cap and parks exactly at ten', () => {
    // Empty with five hours elapsed: 30 periods accrue, capped at 10.
    const state = computeBoosters(0, new Date(T0), T0 + 300 * MIN);
    expect(state.available).toBe(BOOSTER_CAP);
    expect(state.nextRefillInMs).toBe(0);
  });

  it('clamps a corrupt stored count instead of exploding', () => {
    expect(computeBoosters(-5, new Date(T0), T0).available).toBe(0);
    expect(computeBoosters(99, new Date(T0), T0).available).toBe(BOOSTER_CAP);
  });

  it('stocks a never-reconciled legacy row (null anchor, 0 stored) to the cap', () => {
    const state = computeBoosters(0, null, T0);
    expect(state.available).toBe(BOOSTER_CAP);
    expect(state.lastRefillAt.getTime()).toBe(T0);
    expect(state.nextRefillInMs).toBe(0);
  });

  it('reconciles a fully stocked signup at the cap', () => {
    // New accounts are created with `freeBoosters: BOOSTER_CAP`: day one
    // shows 10/10 with the clock parked until the first spend.
    const state = computeBoosters(BOOSTER_CAP, null, T0);
    expect(state.available).toBe(BOOSTER_CAP);
    expect(state.nextRefillInMs).toBe(0);
  });

  it('accepts ISO strings as anchors', () => {
    const state = computeBoosters(0, new Date(T0).toISOString(), T0 + 10 * MIN);
    expect(state.available).toBe(1);
  });

  it('treats garbage and future anchors as now', () => {
    expect(computeBoosters(2, 'garbage', T0).available).toBe(2);
    expect(computeBoosters(2, new Date(T0 + MIN), T0).available).toBe(2);
  });

  it('never loses fractional time across reconciliations', () => {
    // Three 9-minute reads accrue nothing, then the 30th minute lands 3.
    let stored = 0;
    let anchor: Date | null = new Date(T0);
    for (const at of [9 * MIN, 18 * MIN, 27 * MIN, 30 * MIN]) {
      const state = computeBoosters(stored, anchor, T0 + at);
      stored = state.available;
      anchor = state.lastRefillAt;
    }
    expect(stored).toBe(3);
  });
});

describe('tier periods', () => {
  const PRO_REFILL_MS = 3 * MIN;

  it('accrues three times faster on the PRO period', () => {
    const free = computeBoosters(0, new Date(T0), T0 + 9 * MIN);
    expect(free.available).toBe(0);
    const pro = computeBoosters(0, new Date(T0), T0 + 9 * MIN, PRO_REFILL_MS);
    expect(pro.available).toBe(3);
    expect(pro.nextRefillInMs).toBe(PRO_REFILL_MS);
  });

  it('keeps the same cap on every tier', () => {
    const pro = computeBoosters(9, new Date(T0), T0 + 60 * MIN, PRO_REFILL_MS);
    expect(pro.available).toBe(BOOSTER_CAP);
    expect(pro.nextRefillInMs).toBe(0);
  });

  it('falls back to the FREE period for garbage input', () => {
    expect(computeBoosters(0, new Date(T0), T0, NaN).nextRefillInMs).toBe(BOOSTER_REFILL_MS);
    expect(computeBoosters(0, new Date(T0), T0, -5).nextRefillInMs).toBe(BOOSTER_REFILL_MS);
  });
});
