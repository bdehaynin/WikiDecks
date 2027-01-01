/**
 * lib/party-guest.ts
 * ---------------------------------------------------------------------------
 * A friend who plays a group battle without an account: they give a name, join from the link and
 * answer. Everything that needs cards or an account (proposing a card, hosting, opening a group)
 * stays with the players. The server side is in `lib/server/party-guest.ts`.
 */

import { parseUsername, usernameBlocked } from '@/lib/username';

/** Holds an unguessable token and nothing else: the seat and its name are in the group. */
export const PARTY_GUEST_COOKIE = 'wd_party_guest';

/** Long enough for an evening of games, and to read the last ranking again the next morning. */
export const PARTY_GUEST_MAX_AGE_SECONDS = 24 * 60 * 60;

const GUEST_ID = 'guest-';
/** Shown after the name, which no player's own name can contain. */
const GUEST_SUFFIX = ' (guest)';

/** A visitor who has no seat anywhere: they can look at the group, and nobody has this id. */
export const PARTY_VISITOR_ID = `${GUEST_ID}visitor`;

export const isPartyGuestId = (id: string): boolean => id.startsWith(GUEST_ID);
export const partyGuestId = (digest: string): string => `${GUEST_ID}${digest}`;

export const guestPlayerName = (name: string): string => `${name}${GUEST_SUFFIX}`;
/** The name a guest typed, from the one the others see. */
export const guestOwnName = (username: string): string =>
  username.endsWith(GUEST_SUFFIX) ? username.slice(0, -GUEST_SUFFIX.length) : username;

/** A guest's name under the same rules as a player's. `blockedWords` is the deployment's own list. */
export function readGuestName(
  value: unknown,
  blockedWords = '',
): { ok: true; name: string } | { ok: false; error: string } {
  const parsed = parseUsername(value);
  if (!parsed.ok)
    return {
      ok: false,
      error: 'Use 3 to 24 letters, numbers, underscores or hyphens for your name.',
    };
  if (usernameBlocked(parsed.username, blockedWords))
    return { ok: false, error: 'This name contains a word that is not allowed.' };
  return { ok: true, name: parsed.username };
}
