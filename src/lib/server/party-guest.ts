/**
 * lib/server/party-guest.ts
 * ---------------------------------------------------------------------------
 * Who a visitor without an account is in a group battle. Their id is drawn from the token in their
 * cookie, so the id, which the whole group can read, never lets anyone answer in their place, and
 * there is nothing to store besides the seat itself.
 */

import { createHash, randomBytes } from 'node:crypto';

import { cookies } from 'next/headers';

import { isGuestPackToken } from '@/lib/guest-pack';
import {
  PARTY_GUEST_COOKIE,
  PARTY_GUEST_MAX_AGE_SECONDS,
  PARTY_VISITOR_ID,
  partyGuestId,
} from '@/lib/party-guest';

const idOf = (token: string) =>
  partyGuestId(createHash('sha256').update(token).digest('hex').slice(0, 32));

/** The guest this browser is, or `PARTY_VISITOR_ID` when it never joined a group. */
export async function readPartyGuest(): Promise<string> {
  const token = (await cookies()).get(PARTY_GUEST_COOKIE)?.value;
  return isGuestPackToken(token) ? idOf(token) : PARTY_VISITOR_ID;
}

/** Gives this browser an identity of its own for the group battles it joins. */
export async function createPartyGuest(): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  (await cookies()).set(PARTY_GUEST_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: PARTY_GUEST_MAX_AGE_SECONDS,
  });
  return idOf(token);
}
