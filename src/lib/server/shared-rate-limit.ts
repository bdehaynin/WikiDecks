/**
 * lib/server/shared-rate-limit.ts
 * ---------------------------------------------------------------------------
 * Rate limits that hold across server instances.
 *
 * `SlidingWindowLimiter` (lib/rate-limit.ts) keeps its log in process memory,
 * so on Vercel every instance has its own budget. `SharedRateLimiter` keeps
 * that limiter for when the database does not answer, records each allowed
 * attempt in Postgres (`rate_limit_hits`) and counts the window there.
 *
 * - **One round trip:** counting and recording are one statement. Two
 *   requests racing for the last slot can both pass, so a burst may overshoot
 *   by the number of concurrent requests; that is fine for abuse guards.
 * - **Fails open:** if the shared check errors, the per-instance limit still
 *   applies and the error is logged once. A limiter outage must never lock
 *   people out of signing in.
 * - **No personal data:** buckets are a SHA-256 of the limiter name and key,
 *   so emails and IPs never land in the table.
 */

import { createHash } from 'node:crypto';

import { prisma } from '@/lib/prisma';
import { SlidingWindowLimiter, type RateLimitDecision } from '@/lib/rate-limit';

/** Rows older than this are pruned; it exceeds every window in use. */
const RETENTION_MS = 60 * 60 * 1000;
/** Share of checks that also prune expired rows. */
const PRUNE_PROBABILITY = 0.02;

export interface RateLimitStore {
  /** Counts `bucket`'s attempts in the window and records this one if allowed. */
  hit(bucket: string, limit: number, windowMs: number, now: Date): Promise<RateLimitDecision>;
  clear(bucket: string): Promise<void>;
}

export const postgresRateLimitStore: RateLimitStore = {
  async hit(bucket, limit, windowMs, now) {
    const cutoff = new Date(now.getTime() - windowMs);
    const [row] = await prisma.$queryRaw<Array<{ hits: number; oldest: Date | null }>>`
      WITH recent AS (
        SELECT count(*)::int AS hits, min("at") AS oldest
        FROM "rate_limit_hits"
        WHERE "bucket" = ${bucket} AND "at" > ${cutoff}
      ), recorded AS (
        INSERT INTO "rate_limit_hits" ("bucket", "at")
        SELECT ${bucket}, ${now} FROM recent WHERE hits < ${limit}
        RETURNING 1
      )
      SELECT hits, oldest FROM recent
    `;
    if (Math.random() < PRUNE_PROBABILITY) {
      await prisma.$executeRaw`
        DELETE FROM "rate_limit_hits" WHERE "at" < ${new Date(now.getTime() - RETENTION_MS)}
      `;
    }
    const hits = Number(row?.hits ?? 0);
    if (hits < limit) return { allowed: true, retryAfterSeconds: 0 };
    const oldest = row?.oldest ? new Date(row.oldest).getTime() : now.getTime();
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now.getTime()) / 1000)),
    };
  },
  async clear(bucket) {
    await prisma.$executeRaw`DELETE FROM "rate_limit_hits" WHERE "bucket" = ${bucket}`;
  },
};

let warnedUnavailable = false;

export class SharedRateLimiter {
  private readonly local: SlidingWindowLimiter;

  constructor(
    private readonly name: string,
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly store: RateLimitStore = postgresRateLimitStore,
  ) {
    this.local = new SlidingWindowLimiter(limit, windowMs);
  }

  async attempt(key: string, nowMs: number = Date.now()): Promise<RateLimitDecision> {
    // Asked even when this instance would refuse: a password reset handled by
    // another one may have cleared the count.
    const local = this.local.attempt(key, nowMs);
    const bucket = this.bucket(key);
    try {
      return await this.store.hit(bucket, this.limit, this.windowMs, new Date(nowMs));
    } catch (error) {
      if (!warnedUnavailable) {
        warnedUnavailable = true;
        console.error('[rate-limit] shared store unavailable; using per-instance limits', error);
      }
      return local;
    }
  }

  /** Forget a key's attempts. Best effort: on failure the window just runs out. */
  async clear(key: string): Promise<void> {
    this.local.clear(key);
    await this.store.clear(this.bucket(key)).catch((error: unknown) => {
      console.error('[rate-limit] clearing a bucket failed:', error);
    });
  }

  private bucket(key: string): string {
    return createHash('sha256').update(`${this.name}\u0000${key}`).digest('hex');
  }
}

/**
 * Sign-up forms sent, right or wrong, per IP. Loose, because a taken name or a
 * short password is not abuse, and one school or office shares one address.
 */
export const registerAttemptLimiter = new SharedRateLimiter('register-try', 200, 10 * 60 * 1000);
/**
 * Registration abuse guard: 50 accounts created per 10 minutes per IP. A class,
 * an office or one mobile network arrives together from one address when a link
 * goes round, so the security check on every form is the guard against scripts
 * and this only stops a flood.
 */
export const registerLimiter = new SharedRateLimiter('register', 50, 10 * 60 * 1000);

/**
 * Credential-stuffing guards for sign-in: 200 attempts per 10 minutes per
 * IP (right passwords count too, and a class signs in from one address) plus 10
 * attempts per 15 minutes per email (blunts targeted guessing even when the
 * attacker rotates addresses). Either ceiling denies the attempt.
 */
export const loginIpLimiter = new SharedRateLimiter('login-ip', 200, 10 * 60 * 1000);
export const loginEmailLimiter = new SharedRateLimiter('login-email', 10, 15 * 60 * 1000);

/** Password reset requests: per IP and per address, so one inbox is not flooded. */
export const passwordResetIpLimiter = new SharedRateLimiter(
  'password-reset-ip',
  10,
  15 * 60 * 1000,
);
export const passwordResetEmailLimiter = new SharedRateLimiter(
  'password-reset-email',
  3,
  15 * 60 * 1000,
);
/** Token redemption (reset and verify links): blunts guessing, which is hopeless anyway. */
export const authTokenIpLimiter = new SharedRateLimiter('auth-token-ip', 100, 15 * 60 * 1000);
/** "Send the verification email again", per account. */
export const verificationResendLimiter = new SharedRateLimiter('verify-resend', 3, 15 * 60 * 1000);
/** Correcting a mistyped address, per account: each try checks a password and may send an email. */
export const emailChangeLimiter = new SharedRateLimiter('email-change', 5, 60 * 60 * 1000);

/** Private messages: roomy for a real conversation, not for flooding someone. */
export const messageLimiter = new SharedRateLimiter('direct-message', 20, 60 * 1000);
/** At most one alert an hour for the same guild invitation. */
export const inviteAlertLimiter = new SharedRateLimiter('invite-alert', 1, 60 * 60 * 1000);
/** One ring an hour per pair: a friend request can be cancelled and sent again. */
export const friendAlertLimiter = new SharedRateLimiter('friend-alert', 1, 60 * 60 * 1000);
/** Rematches ring too, but not a challenge sent and cancelled over and over. */
export const challengeAlertLimiter = new SharedRateLimiter('challenge-alert', 6, 60 * 60 * 1000);
/** At most one wishlist alert an hour per seller and card, however often it is relisted. */
export const wishlistAlertLimiter = new SharedRateLimiter('wishlist-alert', 1, 60 * 60 * 1000);
/** New cards made from an article on request; each one costs several Wikimedia calls. */
export const discoverLimiter = new SharedRateLimiter('discover', 40, 60 * 60 * 1000);

/**
 * First packs opened without an account, per address. Roomy, because phones on
 * one mobile network can share an address; each browser still gets one pack.
 */
export const guestPackLimiter = new SharedRateLimiter('guest-pack', 200, 60 * 60 * 1000);

/**
 * Joining a group battle without an account, per address. A whole class or a phone network can
 * share one; answers are not counted here.
 */
export const partyGuestLimiter = new SharedRateLimiter('party-guest', 200, 60 * 60 * 1000);

/**
 * Pages that ask Wikimedia on behalf of a visitor, per address. In memory only:
 * a database write for every card opened would cost more than it protects.
 */
export const articleReadLimiter = new SlidingWindowLimiter(90, 60 * 1000);
