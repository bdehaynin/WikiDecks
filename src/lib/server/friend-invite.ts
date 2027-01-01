/**
 * lib/server/friend-invite.ts
 * ---------------------------------------------------------------------------
 * The code in an "Invite a friend" link (`/profile?userId=…&invite=<code>`).
 *
 * Whoever sends that link has already said yes to a friendship, so the friend
 * who opens it adds them in one tap, with no request to wait for. The code is
 * `<last day>-<signature>`: an HMAC of the player and the day with the server
 * secret, so nobody can write one for somebody else. No database row is needed.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

/** A link forgotten in an old chat ends up asking like any other player. */
export const FRIEND_INVITE_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;
const CODE_PATTERN = /^([a-z0-9]{1,6})-([a-f0-9]{16})$/;

function sign(userId: string, lastDay: number): string | null {
  const key = process.env.NEXTAUTH_SECRET;
  if (!key) return null;
  return createHmac('sha256', key)
    .update(`friend-invite:${userId}:${lastDay}`)
    .digest('hex')
    .slice(0, 16);
}

/** The code for one player's invite link, or null without a server secret. */
export function friendInviteCode(userId: string, now: number = Date.now()): string | null {
  const lastDay = Math.floor(now / DAY_MS) + FRIEND_INVITE_DAYS;
  const signature = sign(userId, lastDay);
  return signature && `${lastDay.toString(36)}-${signature}`;
}

/** True when `inviterId` handed out this code and it has not run out. */
export function isFriendInvite(code: unknown, inviterId: string, now: number = Date.now()) {
  const match = typeof code === 'string' ? CODE_PATTERN.exec(code) : null;
  if (!match) return false;
  const lastDay = parseInt(match[1]!, 36);
  if (lastDay < Math.floor(now / DAY_MS)) return false;
  const expected = sign(inviterId, lastDay);
  return expected !== null && timingSafeEqual(Buffer.from(expected), Buffer.from(match[2]!));
}
