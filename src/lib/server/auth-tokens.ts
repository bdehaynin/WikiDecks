/**
 * lib/server/auth-tokens.ts
 * ---------------------------------------------------------------------------
 * Single-use tokens for email links (verify email, reset password).
 *
 * - The raw token (32 random bytes, base64url) only ever exists in the email.
 *   The table stores its SHA-256, so a leaked database row is not a link.
 * - Consumption is one conditional UPDATE: a token can be used once, before
 *   it expires, and only while the account still has the address it was sent
 *   to.
 * - Issuing a new token of a purpose voids older unused ones of that purpose.
 */

import 'server-only';

import { createHash, randomBytes } from 'node:crypto';

import { prisma } from '@/lib/prisma';

export type AuthTokenPurpose = 'VERIFY_EMAIL' | 'RESET_PASSWORD';

export const TOKEN_TTL_MS: Record<AuthTokenPurpose, number> = {
  VERIFY_EMAIL: 48 * 60 * 60 * 1000,
  RESET_PASSWORD: 60 * 60 * 1000,
};

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Shape check before any database work; real tokens are 43 base64url chars. */
export function isWellFormedToken(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{40,64}$/.test(token);
}

export async function issueAuthToken(
  userId: string,
  email: string,
  purpose: AuthTokenPurpose,
  now: Date = new Date(),
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await prisma.$transaction([
    prisma.authToken.updateMany({
      where: { userId, purpose, usedAt: null },
      data: { usedAt: now },
    }),
    prisma.authToken.create({
      data: {
        userId,
        purpose,
        email,
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + TOKEN_TTL_MS[purpose]),
      },
    }),
  ]);
  // Opportunistic cleanup of long-dead rows; never blocks the caller.
  if (Math.random() < 0.05) {
    void prisma.authToken
      .deleteMany({
        where: { expiresAt: { lt: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) } },
      })
      .catch(() => undefined);
  }
  return token;
}

/** The row behind a link that can still be used, or `null`. */
async function findLiveToken(token: string, purpose: AuthTokenPurpose, now: Date) {
  const row = await prisma.authToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      userId: true,
      email: true,
      purpose: true,
      usedAt: true,
      expiresAt: true,
      user: { select: { email: true } },
    },
  });
  if (!row || row.purpose !== purpose || row.usedAt || row.expiresAt <= now) return null;
  return row.user.email === row.email ? row : null;
}

/** Whether a link would still work, without spending it. */
export async function isLiveAuthToken(
  token: string,
  purpose: AuthTokenPurpose,
  now: Date = new Date(),
): Promise<boolean> {
  return isWellFormedToken(token) && (await findLiveToken(token, purpose, now)) !== null;
}

/**
 * Marks the token used and returns its owner, or `null` when the token is
 * unknown, spent, expired, of another purpose, or was sent to an address the
 * account no longer has.
 */
export async function consumeAuthToken(
  token: string,
  purpose: AuthTokenPurpose,
  now: Date = new Date(),
): Promise<{ userId: string; email: string } | null> {
  const row = await findLiveToken(token, purpose, now);
  if (!row) return null;

  const claimed = await prisma.authToken.updateMany({
    where: { id: row.id, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) return null;
  return { userId: row.userId, email: row.email };
}

/**
 * The owner of an already-spent verify link, when that link did confirm the
 * address the account still has. Some mail scanners open links in a real
 * browser and run the page's script, which spends the token before the player
 * clicks; the player's own click must then still read as confirmed.
 */
export async function findSpentVerification(token: string): Promise<{ email: string } | null> {
  const row = await prisma.authToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      purpose: true,
      usedAt: true,
      email: true,
      user: { select: { email: true, emailVerifiedAt: true } },
    },
  });
  if (!row || row.purpose !== 'VERIFY_EMAIL' || !row.usedAt) return null;
  if (row.user.email !== row.email || !row.user.emailVerifiedAt) return null;
  return { email: row.email };
}
