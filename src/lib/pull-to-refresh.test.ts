import { describe, expect, it } from 'vitest';

import {
  LANDING_WINDOW_MS,
  MAX_PULL,
  PULL_THRESHOLD,
  cardTilt,
  cardTurn,
  isArmed,
  isFreshLanding,
  pullDistance,
  pullProgress,
} from './pull-to-refresh';

describe('pullDistance', () => {
  it('is zero for no travel or an upward move', () => {
    expect(pullDistance(0)).toBe(0);
    expect(pullDistance(-40)).toBe(0);
    expect(pullDistance(Number.NaN)).toBe(0);
  });

  it('grows with the finger and never passes the cap', () => {
    expect(pullDistance(40)).toBeGreaterThan(25);
    expect(pullDistance(80)).toBeGreaterThan(pullDistance(40));
    expect(pullDistance(10_000)).toBeLessThanOrEqual(MAX_PULL);
  });

  it('arms after a comfortable thumb pull, not a small nudge', () => {
    expect(isArmed(pullDistance(60))).toBe(false);
    expect(isArmed(pullDistance(160))).toBe(true);
  });
});

describe('card motion', () => {
  it('shows the back at rest and the face once armed', () => {
    expect(cardTurn(0)).toBe(0);
    expect(cardTurn(PULL_THRESHOLD / 2)).toBe(90);
    expect(cardTurn(PULL_THRESHOLD)).toBe(180);
    expect(cardTurn(MAX_PULL)).toBe(180);
  });

  it('straightens its tilt as it turns', () => {
    expect(cardTilt(0)).toBeLessThan(0);
    expect(cardTilt(PULL_THRESHOLD)).toBeCloseTo(0);
  });

  it('clamps progress to 0..1', () => {
    expect(pullProgress(-5)).toBe(0);
    expect(pullProgress(PULL_THRESHOLD * 3)).toBe(1);
  });
});

describe('isFreshLanding', () => {
  it('lands only right after a pull reload', () => {
    expect(isFreshLanding(1_000, 1_500)).toBe(true);
    expect(isFreshLanding(1_000, 1_000 + LANDING_WINDOW_MS)).toBe(false);
    expect(isFreshLanding(2_000, 1_000)).toBe(false);
    expect(isFreshLanding(Number.NaN, 1_000)).toBe(false);
  });
});
