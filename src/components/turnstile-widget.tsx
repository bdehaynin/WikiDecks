'use client';

/**
 * components/turnstile-widget.tsx
 * ---------------------------------------------------------------------------
 * Cloudflare Turnstile verification, shared by pack purchases and
 * registration. Managed checks stay invisible unless a visitor needs to
 * interact with them.
 *
 * The parent owns the token lifecycle: `onVerify` receives the issued token
 * (or null when it expires / errors), and bumping `resetSignal` resets the
 * widget for a fresh token after every attempt - tokens are single-use, so
 * reusing one across attempts always fails server-side.
 *
 * When no site key is configured (local development), nothing renders and
 * the parent must not gate on a token: the server bypasses verification in
 * that case. `isConfigured` lets callers express exactly that.
 */

import { useEffect, useRef } from 'react';
import { Turnstile, type TurnstileInstance } from '@marsidev/react-turnstile';

export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY ?? '';

// Cloudflare's official always-pass test key deliberately renders a visible
// “For testing only” badge. It is used in Preview, where verification is a
// no-op, so keep that test-only badge out of the interface.
const isTurnstileTestKey = TURNSTILE_SITE_KEY === '1x00000000000000000000AA';

/** False in local development (no site key): the server bypasses verification. */
export const isTurnstileConfigured = TURNSTILE_SITE_KEY.length > 0;

export function TurnstileWidget({
  onVerify,
  resetSignal,
}: {
  onVerify: (token: string | null) => void;
  resetSignal: number;
}) {
  const ref = useRef<TurnstileInstance | null>(null);
  const primed = useRef(false);

  // Reset for a fresh token whenever the parent bumps the signal (after
  // every attempt). Skipped on mount: there is nothing to invalidate yet.
  useEffect(() => {
    if (!primed.current) {
      primed.current = true;
      return;
    }
    ref.current?.reset();
    onVerify(null);
  }, [resetSignal, onVerify]);

  if (!isTurnstileConfigured) return null;

  return (
    <div hidden={isTurnstileTestKey}>
      <Turnstile
        ref={ref}
        siteKey={TURNSTILE_SITE_KEY}
        options={{ theme: 'dark', appearance: 'interaction-only' }}
        onSuccess={(token) => onVerify(token)}
        onExpire={() => onVerify(null)}
        onError={() => onVerify(null)}
      />
    </div>
  );
}
