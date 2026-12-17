/**
 * lib/server/recap-share.ts
 * ---------------------------------------------------------------------------
 * Share codes for the season recap page (`/recap/<code>`).
 *
 * A code is `<userId>-<year>-<signature>`. The signature is an HMAC of the
 * player and year with the server secret, so only the player's own Share
 * button can produce a working link: nobody can open another player's recap
 * by guessing an id. No database row is needed.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

const SIGNATURE_LENGTH = 16;
const CODE_PATTERN = /^([A-Za-z0-9]{8,40})-(\d{4})-([a-f0-9]{16})$/;

function secret(): string | null {
  const value = process.env.NEXTAUTH_SECRET;
  return value && value.length > 0 ? value : null;
}

function sign(userId: string, year: number, key: string): string {
  return createHmac('sha256', key)
    .update(`season-recap:${userId}:${year}`)
    .digest('hex')
    .slice(0, SIGNATURE_LENGTH);
}

/** The code for one player's recap of one year, or null without a server secret. */
export function recapShareCode(userId: string, year: number): string | null {
  const key = secret();
  if (!key || !/^[A-Za-z0-9]+$/.test(userId)) return null;
  return `${userId}-${year}-${sign(userId, year, key)}`;
}

/** The player and year a code was issued for, or null when it does not verify. */
export function verifyRecapShareCode(code: unknown): { userId: string; year: number } | null {
  if (typeof code !== 'string') return null;
  const match = CODE_PATTERN.exec(code);
  if (!match) return null;
  const key = secret();
  if (!key) return null;
  const [, userId, yearText, signature] = match as unknown as [string, string, string, string];
  const year = Number(yearText);
  const expected = Buffer.from(sign(userId, year, key));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return { userId, year };
}
