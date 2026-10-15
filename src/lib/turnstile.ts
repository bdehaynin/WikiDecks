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
  expectedAction?: 'signup' | 'pack_open';
  expectedHostnames?: readonly string[];
  timeoutMs?: number;
}

const TEST_SECRETS = new Set([
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
]);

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
  const production = process.env.VERCEL_ENV
    ? process.env.VERCEL_ENV === 'production'
    : process.env.NODE_ENV === 'production';

  if (!secret) {
    if (production || process.env.VERCEL_ENV === 'preview') {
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

  const testSecret = TEST_SECRETS.has(secret);
  if (production && testSecret) return { ok: false, reason: 'error' };
  const hostnames =
    options.expectedHostnames ??
    process.env.TURNSTILE_HOSTNAMES?.split(',')
      .map((host) => host.trim())
      .filter(Boolean) ??
    (production ? ['wiki-decks.com'] : []);
  if (production && hostnames.length === 0) return { ok: false, reason: 'error' };
  if (
    production &&
    hostnames.some(
      (host) => host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost'),
    )
  )
    return { ok: false, reason: 'error' };

  if (typeof token !== 'string' || token.trim().length === 0 || token.length > 2048) {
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
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
    if (!response.ok) return { ok: false, reason: 'error' };
    payload = (await response.json()) as unknown;
  } catch {
    return { ok: false, reason: 'error' };
  }

  if (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as { success?: unknown }).success === true
  ) {
    const result = payload as { action?: unknown; hostname?: unknown };
    // Official dummy keys deliberately omit/replace metadata. They are
    // accepted only outside Production and still must pass Siteverify.
    if (!testSecret && options.expectedAction && result.action !== options.expectedAction)
      return { ok: false, reason: 'failed' };
    if (!testSecret && hostnames.length > 0 && !hostnames.includes(String(result.hostname)))
      return { ok: false, reason: 'failed' };
    return { ok: true };
  }
  return { ok: false, reason: 'failed' };
}
