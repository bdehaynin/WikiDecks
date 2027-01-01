/**
 * lib/rate-limit.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the sliding-window limiter.
 *
 * The clock is injected, so windows, expiries and retry hints are pinned
 * exactly - no timers, no flakes.
 */

import { describe, expect, it } from 'vitest';

import { clientIpFromHeaders, SlidingWindowLimiter } from './rate-limit';

describe('SlidingWindowLimiter', () => {
  it('allows up to the limit, then rejects', () => {
    const limiter = new SlidingWindowLimiter(3, 60_000);
    expect(limiter.attempt('ip-1', 0)).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(limiter.attempt('ip-1', 1_000)).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(limiter.attempt('ip-1', 2_000)).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(limiter.attempt('ip-1', 3_000).allowed).toBe(false);
  });

  it('scopes limits per key', () => {
    const limiter = new SlidingWindowLimiter(1, 60_000);
    expect(limiter.attempt('a', 0).allowed).toBe(true);
    expect(limiter.attempt('a', 1).allowed).toBe(false);
    expect(limiter.attempt('b', 1).allowed).toBe(true);
  });

  it('slides: expired attempts stop counting', () => {
    const limiter = new SlidingWindowLimiter(2, 10_000);
    expect(limiter.attempt('k', 0).allowed).toBe(true);
    expect(limiter.attempt('k', 1_000).allowed).toBe(true);
    expect(limiter.attempt('k', 2_000).allowed).toBe(false);
    // The t=0 attempt expired at t=10_000.
    expect(limiter.attempt('k', 10_001).allowed).toBe(true);
  });

  it('reports how long to wait', () => {
    const limiter = new SlidingWindowLimiter(1, 30_000);
    limiter.attempt('k', 0);
    const rejected = limiter.attempt('k', 5_000);
    expect(rejected.allowed).toBe(false);
    expect(rejected.retryAfterSeconds).toBe(25);
  });

  it('floors the retry hint at one second', () => {
    const limiter = new SlidingWindowLimiter(1, 1_000);
    limiter.attempt('k', 0);
    const rejected = limiter.attempt('k', 999);
    expect(rejected.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  it('forgets only the oldest visitor once it holds too many', () => {
    const limiter = new SlidingWindowLimiter(1, 60_000);
    for (let i = 0; i < 5_001; i += 1) limiter.attempt(`ip-${i}`, 0);
    expect(limiter.attempt('ip-1', 1).allowed).toBe(false);
    expect(limiter.attempt('ip-5000', 1).allowed).toBe(false);
    expect(limiter.attempt('ip-0', 1).allowed).toBe(true);
  });
});

describe('clientIpFromHeaders', () => {
  it('takes the first forwarded address', () => {
    const headers = new Headers({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8' });
    expect(clientIpFromHeaders(headers)).toBe('1.2.3.4');
  });

  it('falls back to x-real-ip, then unknown', () => {
    expect(clientIpFromHeaders(new Headers({ 'x-real-ip': '9.9.9.9' }))).toBe('9.9.9.9');
    expect(clientIpFromHeaders(new Headers())).toBe('unknown');
  });
});
