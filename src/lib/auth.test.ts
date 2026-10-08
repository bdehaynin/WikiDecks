/**
 * lib/auth.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for OAuth username derivation: profile names become valid,
 * register-compatible usernames, with deterministic fallbacks when the name
 * is missing or unusable.
 */

import { describe, expect, it } from 'vitest';

import { sanitizeOAuthUsername } from './auth';

describe('sanitizeOAuthUsername', () => {
  it('keeps clean names, trimming spaces', () => {
    expect(sanitizeOAuthUsername('Ada Lovelace', 'ada@example.com')).toBe('AdaLovelace');
    expect(sanitizeOAuthUsername('  taylor-swift_13  ', 't@example.com')).toBe('taylor-swift_13');
  });

  it('falls back to the email local part when the name is missing', () => {
    expect(sanitizeOAuthUsername(null, 'grace.hopper@example.com')).toBe('gracehopper');
    expect(sanitizeOAuthUsername('', 'alan@turing.test')).toBe('alan');
  });

  it('falls back to trainer when nothing usable remains', () => {
    expect(sanitizeOAuthUsername('!!!', '!!!@example.com')).toBe('trainer');
    expect(sanitizeOAuthUsername(null, 'ab@example.com')).toBe('trainer');
  });

  it('truncates to the 24-character register limit', () => {
    expect(
      sanitizeOAuthUsername('averylongdisplaynamethatkeepsgoing', 'x@example.com').length,
    ).toBeLessThanOrEqual(24);
  });
});
