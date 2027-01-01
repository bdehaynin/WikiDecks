/**
 * lib/guest-pack.ts
 * ---------------------------------------------------------------------------
 * The pack a visitor opens before having an account: what the browser keeps
 * and what the pages say about it. The database side is in
 * `lib/server/guest-packs.ts` and `lib/server/guest-pack-claim.ts`.
 */

import type { PackOpening } from '@/lib/packs';

export const GUEST_PACK_PATH = '/first-pack';

/** The same, for someone who goes on to `callbackUrl` (an invite) once they have an account. */
export function guestPackUrl(callbackUrl?: string | null): string {
  return callbackUrl
    ? `${GUEST_PACK_PATH}?callbackUrl=${encodeURIComponent(callbackUrl)}`
    : GUEST_PACK_PATH;
}

/** Holds an unguessable token and nothing else; the pack itself is in the database. */
export const GUEST_PACK_COOKIE = 'wd_guest_pack';

/** How long the cards wait for an account, and how long the cookie lives. */
export const GUEST_PACK_DAYS = 30;
export const GUEST_PACK_MAX_AGE_SECONDS = GUEST_PACK_DAYS * 24 * 60 * 60;

/** Where a visitor stands with their free pack. */
export type GuestPackState =
  | { kind: 'none' }
  | { kind: 'waiting'; opening: PackOpening }
  /** Its cards already went to an account. */
  | { kind: 'claimed' };

/** 32 random bytes in base64url. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function isGuestPackToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN.test(value);
}

/** The token in a raw `Cookie` header, or null. */
export function guestPackTokenFromHeader(header: string | null): string | null {
  for (const part of (header ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === GUEST_PACK_COOKIE && isGuestPackToken(value)) return value;
  }
  return null;
}
