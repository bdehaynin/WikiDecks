/**
 * lib/guest-pack.test.ts
 * ---------------------------------------------------------------------------
 * Finding the first-pack token in a raw `Cookie` header.
 */

import { describe, expect, it } from 'vitest';

import { GUEST_PACK_COOKIE, guestPackTokenFromHeader, isGuestPackToken } from './guest-pack';

const TOKEN = 'a'.repeat(43);

describe('guestPackTokenFromHeader', () => {
  it('finds the token among other cookies', () => {
    expect(guestPackTokenFromHeader(`theme=dark; ${GUEST_PACK_COOKIE}=${TOKEN}; x=1`)).toBe(TOKEN);
  });

  it('answers null when there is no cookie, or one we never wrote', () => {
    expect(guestPackTokenFromHeader(null)).toBeNull();
    expect(guestPackTokenFromHeader('theme=dark')).toBeNull();
    expect(guestPackTokenFromHeader(`${GUEST_PACK_COOKIE}=short`)).toBeNull();
    expect(guestPackTokenFromHeader(`x${GUEST_PACK_COOKIE}=${TOKEN}`)).toBeNull();
  });
});

describe('isGuestPackToken', () => {
  it('accepts exactly 32 bytes of base64url', () => {
    expect(isGuestPackToken(TOKEN)).toBe(true);
    expect(isGuestPackToken(`${TOKEN}a`)).toBe(false);
    expect(isGuestPackToken(`${'a'.repeat(42)}.`)).toBe(false);
    expect(isGuestPackToken(undefined)).toBe(false);
  });
});
