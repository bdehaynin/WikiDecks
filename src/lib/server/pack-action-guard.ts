import 'server-only';

import { prisma } from '@/lib/prisma';
import { verifyTurnstileToken } from '@/lib/turnstile';

const WINDOW_MS = 60_000;
const STEP_UP_AFTER = 5;
const HARD_LIMIT = 60;
const VERIFIED_GRACE_MS = 10 * 60_000;

export type PackActionDecision =
  | { allowed: true }
  | {
      allowed: false;
      status: 403 | 428 | 429 | 503;
      code:
        'TURNSTILE_FAILED' | 'TURNSTILE_REQUIRED' | 'PACK_RATE_LIMITED' | 'TURNSTILE_UNAVAILABLE';
      message: string;
    };

/**
 * Shared, atomic per-user throttling for pack mutations. The database row
 * makes this consistent across serverless instances and deployment regions.
 */
export async function guardPackAction({
  userId,
  token,
  ip,
}: {
  userId: string;
  token?: string | null;
  ip?: string;
}): Promise<PackActionDecision> {
  const [state] = await prisma.$queryRaw<Array<{ requestCount: number; isVerified: boolean }>>`
    INSERT INTO pack_action_windows (user_id, window_started_at, request_count, verified_until)
    VALUES (${userId}, CURRENT_TIMESTAMP, 1, NULL)
    ON CONFLICT (user_id) DO UPDATE SET
      window_started_at = CASE
        WHEN pack_action_windows.window_started_at <=
          CURRENT_TIMESTAMP - (${WINDOW_MS} * INTERVAL '1 millisecond')
          THEN CURRENT_TIMESTAMP
        ELSE pack_action_windows.window_started_at
      END,
      request_count = CASE
        WHEN pack_action_windows.window_started_at <=
          CURRENT_TIMESTAMP - (${WINDOW_MS} * INTERVAL '1 millisecond')
          THEN 1
        ELSE pack_action_windows.request_count + 1
      END,
      verified_until = CASE
        WHEN pack_action_windows.verified_until > CURRENT_TIMESTAMP
          THEN pack_action_windows.verified_until
        ELSE NULL
      END
    RETURNING request_count AS "requestCount",
      (verified_until > CURRENT_TIMESTAMP) AS "isVerified"
  `;
  if (!state) throw new Error('Pack-action limiter did not return its updated state.');

  if (state.requestCount > HARD_LIMIT) {
    return {
      allowed: false,
      status: 429,
      code: 'PACK_RATE_LIMITED',
      message: 'You’ve opened packs too quickly. Please wait one minute before trying again.',
    };
  }

  if (state.isVerified) return { allowed: true };
  if (state.requestCount <= STEP_UP_AFTER) return { allowed: true };

  const secretConfigured = Boolean(process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY);
  if (!secretConfigured && process.env.NODE_ENV !== 'production') return { allowed: true };
  if (!secretConfigured) {
    return {
      allowed: false,
      status: 503,
      code: 'TURNSTILE_UNAVAILABLE',
      message: 'Pack openings are temporarily unavailable. Please try again later.',
    };
  }

  if (!token) {
    return {
      allowed: false,
      status: 428,
      code: 'TURNSTILE_REQUIRED',
      message: 'Please complete the security check to continue opening packs.',
    };
  }

  const verdict = await verifyTurnstileToken(token, ip, { expectedAction: 'pack_open' });
  if (!verdict.ok) {
    return {
      allowed: false,
      status: 403,
      code: 'TURNSTILE_FAILED',
      message: 'We couldn’t verify the security check. Please try again.',
    };
  }

  await prisma.$executeRaw`
    UPDATE pack_action_windows
    SET verified_until = CURRENT_TIMESTAMP + (${VERIFIED_GRACE_MS} * INTERVAL '1 millisecond')
    WHERE user_id = ${userId}
  `;
  return { allowed: true };
}
