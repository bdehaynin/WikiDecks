'use client';

/**
 * components/turnstile-widget.tsx
 * ---------------------------------------------------------------------------
 * Cloudflare Turnstile challenge box, shared by pack purchases and
 * registration.
 *
 * The parent owns the token lifecycle: `onVerify` receives the issued token
 * (or null when it expires / errors), and bumping `resetSignal` resets the
 * widget for a fresh token after every attempt — tokens are single-use, so
 * reusing one across attempts always fails server-side.
 *
 * When no site key is configured (local development), nothing renders and
 * the parent must not gate on a token: the server bypasses verification in
 * that case. `isConfigured` lets callers express exactly that.
 */

import { useEffect, useRef } from 'react';
import { Turnstile, type TurnstileInstance } from '@marsidev/react-turnstile';

export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY ?? '';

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
    <Turnstile
      ref={ref}
      siteKey={TURNSTILE_SITE_KEY}
      options={{ theme: 'dark' }}
      onSuccess={(token) => onVerify(token)}
      onExpire={() => onVerify(null)}
      onError={() => onVerify(null)}
    />
  );
}
