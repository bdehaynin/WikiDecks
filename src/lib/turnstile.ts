/**
 * lib/turnstile.ts
 * ---------------------------------------------------------------------------
 * Cloudflare Turnstile bot verification for the economy-sensitive routes
 * (pack purchases, registration).
 *
 * The client renders the widget (`TurnstileWidget`) and sends the issued
 * token with the request; the route verifies it here against Cloudflare's
 * `siteverify` endpoint. The token is single-use and short-lived, so the
 * client resets the widget after every attempt and the server never caches
 * verdicts.
 *
 * ## Testability
 *
 * The secret and the fetch implementation are injectable, so unit tests pin
 * success / failure / missing / network-error behaviour without touching the
 * network or env. This module never reads `process.env` except as a default
 * inside the function, and no client component imports it - the secret
 * travels to Cloudflare, never to the browser.
 */

export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export type TurnstileVerdict = { ok: true } | { ok: false; reason: 'missing' | 'failed' | 'error' };

export interface VerifyTurnstileOptions {
  /** Defaults to `CLOUDFLARE_TURNSTILE_SECRET_KEY`. Injected in tests. */
  secret?: string;
  /** Defaults to global `fetch`. Injected in tests. */
  fetchImpl?: typeof fetch;
}

/**
 * Verify a Turnstile token with Cloudflare.
 *
 * `token` empty → `{ ok: false, reason: 'missing' }` without a network
 * call. Cloudflare answering `success: false` → `'failed'`. Transport or
 * parse errors → `'error'` (fail closed: a bot that can break the check
 * must not sail through it).
 *
 * ## Development bypass
 *
 * When no secret is configured outside production (local development,
 * tests), verification is skipped with a loud warning and the token is
 * accepted. In production a missing secret fails closed: bot checks must
 * never silently pass in a real deployment.
 */
export async function verifyTurnstileToken(
  token: string | null | undefined,
  ip?: string,
  options: VerifyTurnstileOptions = {},
): Promise<TurnstileVerdict> {
  const secret = options.secret ?? process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY;

  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      console.error(
        '[turnstile] CLOUDFLARE_TURNSTILE_SECRET_KEY is not set - bot verification REFUSED. ' +
          'Set the secret key; nothing verifies until then.',
      );
      return { ok: false, reason: 'error' };
    }
    console.warn(
      '[turnstile] CLOUDFLARE_TURNSTILE_SECRET_KEY is not set - bot verification BYPASSED. ' +
        'Never deploy like this: set the secret key in production.',
    );
    return { ok: true };
  }

  if (typeof token !== 'string' || token.length === 0) {
    return { ok: false, reason: 'missing' };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set('remoteip', ip);

  let payload: unknown;
  try {
    const response = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    payload = (await response.json()) as unknown;
  } catch {
    return { ok: false, reason: 'error' };
  }

  if (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as { success?: unknown }).success === true
  ) {
    return { ok: true };
  }
  return { ok: false, reason: 'failed' };
}
