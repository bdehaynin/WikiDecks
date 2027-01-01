/**
 * app/api/auth/register/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/auth/register` - account creation.
 *
 * Exists as a route handler rather than a Server Action because sign-up is a
 * mutation that benefits from being callable from anywhere (the login page,
 * a future mobile client, tests) with one obvious, auditable contract.
 *
 * ## Security notes
 *
 * - Passwords are hashed with scrypt before storage and are never returned,
 *   logged, or included in an error message.
 * - Duplicate email/username are reported with `409` and the *specific* field,
 *   because this is a first-party form where the user typed the value; it is
 *   not an enumeration oracle for arbitrary queries.
 * - Registration is rate-limited per IP, across servers (200 forms and 50 new
 *   accounts / 10 min, `429` with a `Retry-After` hint): see
 *   `lib/server/shared-rate-limit.ts`.
 * - A Cloudflare Turnstile token is required (missing: 400, rejected: 403),
 *   verified before validation so scripts cannot probe the endpoint cheaply.
 *   Local development bypasses verification only when no secret is
 *   configured - see `lib/turnstile.ts`.
 * - Every failure path returns the same shape so clients never have to parse
 *   prose.
 */

import { NextResponse } from 'next/server';

import { prisma } from '@/lib/prisma';
import { sameUsername } from '@/lib/username';
import { BOOSTER_CAP } from '@/lib/boosters';
import { guestPackTokenFromHeader } from '@/lib/guest-pack';
import { clientIpFromHeaders, type RateLimitDecision } from '@/lib/rate-limit';
import { registerAttemptLimiter, registerLimiter } from '@/lib/server/shared-rate-limit';
import { verifyTurnstileToken } from '@/lib/turnstile';
import { hashPassword } from '@/lib/auth/password';
import { sendVerificationEmail } from '@/lib/server/account-emails';
import { claimGuestPack } from '@/lib/server/guest-pack-claim';
import { registerErrors } from '@/lib/register-input';
import { DIRECT, validSource } from '@/lib/visit-source';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';

interface RegisterBody {
  email?: unknown;
  username?: unknown;
  password?: unknown;
  /** Cloudflare Turnstile token, issued by the widget and single-use. */
  turnstileToken?: unknown;
  /** Where the visit came from, as a label from `lib/visit-source.ts`. */
  source?: unknown;
  /** True when the player ticked the free-pack reminder emails. */
  packReminders?: unknown;
}

function fail(message: string, status: number, field?: string) {
  return NextResponse.json({ error: message, field }, { status });
}

function tooMany(decision: RateLimitDecision) {
  const minutes = Math.max(1, Math.ceil(decision.retryAfterSeconds / 60));
  return NextResponse.json(
    {
      error: `Too many sign-ups from this network. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
    },
    { status: 429, headers: { 'Retry-After': String(decision.retryAfterSeconds) } },
  );
}

export async function POST(request: Request) {
  const ip = clientIpFromHeaders(request.headers);
  // Abuse guard first: enumeration and mass-creation cost nothing to attempt,
  // so they must cost little to reject. Runs before JSON parsing on purpose.
  const attempt = await registerAttemptLimiter.attempt(ip);
  if (!attempt.allowed) return tooMany(attempt);

  let body: RegisterBody;
  try {
    body = (await readBody(request)) as RegisterBody;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const turnstileToken = typeof body.turnstileToken === 'string' ? body.turnstileToken : '';

  // Bot check rides with the rate limit, before validation and before any
  // database work: scripts must not learn which emails exist (409s) for free.
  // Missing token is a client bug (400); a rejected token is a bot (403).
  if (!turnstileToken) {
    return fail('Bot verification is required to create an account.', 400, 'turnstileToken');
  }
  const turnstile = await verifyTurnstileToken(turnstileToken, ip, { expectedAction: 'signup' });
  if (!turnstile.ok) {
    return fail(
      'Bot verification failed. Complete the challenge and try again.',
      403,
      'turnstileToken',
    );
  }

  if (!email || !username || !password) {
    return fail('Email, username and password are all required.', 400);
  }

  // The form checks the same rules first; the blocked words are only known here.
  const errors = registerErrors({ email, username, password }, process.env.USERNAME_BLOCKED_WORDS);
  for (const field of ['email', 'username', 'password'] as const) {
    if (errors[field]) return fail(errors[field], 400, field);
  }

  // Hash before touching the database: an existing account should not cost the
  // request ~100 ms of scrypt work it will not use.
  // Case-insensitive, like the availability check and renames: "Ada" and
  // "ada" must not be two different players.
  const existing = await prisma.user.findFirst({
    where: { OR: [{ email }, { username: sameUsername(username) }] },
    select: { email: true, username: true },
  });

  if (existing) {
    if (existing.email === email) {
      return fail('An account with that email already exists.', 409, 'email');
    }
    return fail('That username is already taken.', 409, 'username');
  }

  const creation = await registerLimiter.attempt(ip);
  if (!creation.allowed) return tooMany(creation);

  const passwordHash = await hashPassword(password);

  try {
    const user = await prisma.user.create({
      data: {
        email,
        username,
        passwordHash,
        // New players start broke: earn wikicoins through play, not signup.
        coins: 0,
        // Fully stocked: day one opens packs now instead of waiting out the
        // first refill period (mirrors the `freeBoosters` column default).
        freeBoosters: BOOSTER_CAP,
        signupSource: validSource(body.source) ?? DIRECT,
        // Opt-in: off unless they ticked it themselves.
        emailFreePack: body.packReminders === true,
      },
      select: { id: true, username: true, email: true, coins: true },
    });

    // The pack they opened before signing up, if there was one. Never fails the signup.
    await claimGuestPack(user.id, guestPackTokenFromHeader(request.headers.get('cookie')));

    // Confirmation email: a failure here never fails the signup; the player
    // can send another link from Settings.
    try {
      await sendVerificationEmail(user, request.url);
    } catch (error) {
      console.error(
        '[auth/register] verification email failed:',
        error instanceof Error ? error.message : error,
      );
    }

    return NextResponse.json({ user }, { status: 201 });
  } catch (error) {
    // Unique-constraint race: two requests for the same email or name passed the
    // check above and one lost. Say which one, as that check would have.
    if (error instanceof Error && error.message.includes('Unique constraint')) {
      const same = await prisma.user
        .findFirst({ where: { email }, select: { id: true } })
        .catch(() => null);
      return same
        ? fail('An account with that email already exists.', 409, 'email')
        : fail('That username is already taken.', 409, 'username');
    }
    throw error;
  }
}
