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
 * - Registration is rate-limited per IP (10 attempts / 10 min, `429` with a
 *   `Retry-After` hint). The bucket lives in process memory - see
 *   `lib/rate-limit.ts` - so a multi-instance deployment needs a shared
 *   store before this faces real abuse.
 * - A Cloudflare Turnstile token is required (missing: 400, rejected: 403),
 *   verified before validation so scripts cannot probe the endpoint cheaply.
 *   Local development bypasses verification only when no secret is
 *   configured - see `lib/turnstile.ts`.
 * - Every failure path returns the same shape so clients never have to parse
 *   prose.
 */

import { NextResponse } from 'next/server';

import { prisma } from '@/lib/prisma';
import { BOOSTER_CAP } from '@/lib/boosters';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { registerLimiter } from '@/lib/server/shared-rate-limit';
import { verifyTurnstileToken } from '@/lib/turnstile';
import { hashPassword, PASSWORD_MAX_LENGTH, validatePasswordStrength } from '@/lib/auth/password';
import { sendVerificationEmail } from '@/lib/server/account-emails';
import { usernameBlocked } from '@/lib/username';

export const runtime = 'nodejs';

/** Username rules: 3-24 chars, letters/digits/underscore/hyphen. */
const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{3,24}$/;

/**
 * Deliberately permissive: enough to catch obvious typos without rejecting
 * valid addresses. Full RFC 5322 validation rejects real addresses.
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

interface RegisterBody {
  email?: unknown;
  username?: unknown;
  password?: unknown;
  /** Cloudflare Turnstile token, issued by the widget and single-use. */
  turnstileToken?: unknown;
}

function fail(message: string, status: number, field?: string) {
  return NextResponse.json({ error: message, field }, { status });
}

export async function POST(request: Request) {
  // Abuse guard first: enumeration and mass-creation cost nothing to attempt,
  // so they must cost little to reject. Runs before JSON parsing on purpose.
  const decision = await registerLimiter.attempt(clientIpFromHeaders(request.headers));
  if (!decision.allowed) {
    return NextResponse.json(
      { error: 'Too many registration attempts. Try again shortly.' },
      {
        status: 429,
        headers: { 'Retry-After': String(decision.retryAfterSeconds) },
      },
    );
  }

  let body: RegisterBody;
  try {
    body = (await request.json()) as RegisterBody;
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
  const turnstile = await verifyTurnstileToken(
    turnstileToken,
    clientIpFromHeaders(request.headers),
    { expectedAction: 'signup' },
  );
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

  if (password.length > PASSWORD_MAX_LENGTH) {
    return fail(`Password must be at most ${PASSWORD_MAX_LENGTH} characters.`, 400, 'password');
  }

  if (!EMAIL_PATTERN.test(email)) {
    return fail('That does not look like a valid email address.', 400, 'email');
  }

  if (!USERNAME_PATTERN.test(username)) {
    return fail(
      'Username must be 3-24 characters, using only letters, numbers, underscores or hyphens.',
      400,
      'username',
    );
  }
  // Same reserved names as a rename in settings (no staff impersonation).
  if (usernameBlocked(username, process.env.USERNAME_BLOCKED_WORDS)) {
    return fail('This username contains a word that is not allowed.', 400, 'username');
  }

  const strengthError = validatePasswordStrength(password);
  if (strengthError) return fail(strengthError, 400, 'password');

  // Hash before touching the database: an existing account should not cost the
  // request ~100 ms of scrypt work it will not use.
  // Case-insensitive, like the availability check and renames: "Ada" and
  // "ada" must not be two different players.
  const existing = await prisma.user.findFirst({
    where: { OR: [{ email }, { username: { equals: username, mode: 'insensitive' } }] },
    select: { email: true, username: true },
  });

  if (existing) {
    if (existing.email === email) {
      return fail('An account with that email already exists.', 409, 'email');
    }
    return fail('That username is already taken.', 409, 'username');
  }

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
      },
      select: { id: true, username: true, email: true, coins: true },
    });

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
    // Unique-constraint race: two requests for the same email passed the check
    // above and one lost. Report it as a normal conflict rather than a 500.
    if (error instanceof Error && error.message.includes('Unique constraint')) {
      return fail('That email or username is already registered.', 409);
    }
    throw error;
  }
}
