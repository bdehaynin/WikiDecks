'use client';

/**
 * components/turnstile-widget.tsx
 * ---------------------------------------------------------------------------
 * Cloudflare Turnstile verification for registration and pack-action
 * step-up checks. Pack verification is requested only after burst activity.
 *
 * Registration owns its token lifecycle through `TurnstileWidget`. Pack
 * challenges are executed on demand by `TurnstileChallengeProvider`.
 *
 * When no site key is configured (local development), nothing renders and
 * the parent must not gate on a token: the server bypasses verification in
 * that case. `isConfigured` lets callers express exactly that.
 */

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Turnstile, type TurnstileInstance } from '@marsidev/react-turnstile';
import type { ReactNode } from 'react';

export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY ?? '';

// Cloudflare's official always-pass test key deliberately renders a visible
// “For testing only” badge. It is used in Preview, where verification is a
// no-op, so keep that test-only badge out of the interface.
const isTurnstileTestKey = TURNSTILE_SITE_KEY === '1x00000000000000000000AA';
const unavailableChallenge = async (): Promise<string> => {
  throw new Error('Pack openings are temporarily unavailable. Please try again later.');
};

/** False in local development (no site key): the server bypasses verification. */
export const isTurnstileConfigured = TURNSTILE_SITE_KEY.length > 0;

/** Silent waiting looks broken after this long; past the second, it is most likely blocked. */
const CHECK_SLOW_MS = 4_000;
const CHECK_BLOCKED_MS = 20_000;
/** A pack waits this long for the check to appear before it says why nothing happens. */
const CHALLENGE_LOAD_MS = 20_000;
const BLOCKED_MESSAGE =
  'The security check did not load. An ad blocker or a strict network can stop it: allow challenges.cloudflare.com or try another browser, then reload the page.';

export function TurnstileWidget({
  onVerify,
  resetSignal,
}: {
  onVerify: (token: string | null) => void;
  resetSignal: number;
}) {
  const ref = useRef<TurnstileInstance | null>(null);
  const primed = useRef(false);
  // The parent's button stays off until the token arrives, so say what it waits for.
  const [state, setState] = useState<'waiting' | 'slow' | 'blocked' | 'interactive' | 'done'>(
    'waiting',
  );
  const waiting = state === 'waiting' || state === 'slow';

  useEffect(() => {
    if (!isTurnstileConfigured || !waiting) return;
    const timer = window.setTimeout(
      () => setState(state === 'waiting' ? 'slow' : 'blocked'),
      state === 'waiting' ? CHECK_SLOW_MS : CHECK_BLOCKED_MS - CHECK_SLOW_MS,
    );
    return () => window.clearTimeout(timer);
  }, [state, waiting]);

  // Reset for a fresh token whenever the parent bumps the signal (after
  // every attempt). Skipped on mount: there is nothing to invalidate yet.
  useEffect(() => {
    if (!primed.current) {
      primed.current = true;
      return;
    }
    ref.current?.reset();
    onVerify(null);
    setState('waiting');
  }, [resetSignal, onVerify]);

  if (!isTurnstileConfigured) return null;

  return (
    <>
      <div hidden={isTurnstileTestKey}>
        <Turnstile
          ref={ref}
          siteKey={TURNSTILE_SITE_KEY}
          options={{ theme: 'dark', appearance: 'interaction-only', action: 'signup' }}
          scriptOptions={{ onError: () => setState('blocked') }}
          onBeforeInteractive={() => setState('interactive')}
          onSuccess={(token) => {
            setState('done');
            onVerify(token);
          }}
          onExpire={() => {
            setState('waiting');
            onVerify(null);
          }}
          onError={() => {
            setState('blocked');
            onVerify(null);
          }}
          onUnsupported={() => setState('blocked')}
        />
      </div>
      {state === 'slow' ? (
        <p role="status" className="text-xs text-ink-muted">
          Checking your browser…
        </p>
      ) : null}
      {state === 'blocked' ? (
        <p role="alert" className="text-xs text-amber-700 dark:text-amber-200">
          {BLOCKED_MESSAGE}
        </p>
      ) : null}
    </>
  );
}

type ChallengeContextValue = { requestTurnstileToken: () => Promise<string> };
const ChallengeContext = createContext<ChallengeContextValue | null>(null);

/** One lazily-executed widget shared by the pack stage, not one per panel. */
export function TurnstileChallengeProvider({ children }: { children: ReactNode }) {
  const widgetRef = useRef<TurnstileInstance | null>(null);
  const resolveRef = useRef<((token: string) => void) | null>(null);
  const rejectRef = useRef<((error: Error) => void) | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isWidgetReady, setIsWidgetReady] = useState(false);
  const executeIssuedRef = useRef(false);

  const requestTurnstileToken = useCallback(() => {
    if (!isTurnstileConfigured) {
      return Promise.reject(
        new Error('Pack openings are temporarily unavailable. Please try again later.'),
      );
    }
    if (resolveRef.current) {
      return Promise.reject(new Error('A security check is already in progress.'));
    }

    return new Promise<string>((resolve, reject) => {
      resolveRef.current = resolve;
      rejectRef.current = reject;
      setIsWidgetReady(false);
      setIsChecking(true);
      const timeout = window.setTimeout(() => {
        const rejectPending = rejectRef.current;
        resolveRef.current = null;
        rejectRef.current = null;
        executeIssuedRef.current = false;
        setIsChecking(false);
        rejectPending?.(new Error('The security check took too long. Please try again.'));
      }, 120_000);
      const finish = () => window.clearTimeout(timeout);
      const originalResolve = resolveRef.current;
      const originalReject = rejectRef.current;
      resolveRef.current = (token) => {
        finish();
        originalResolve(token);
      };
      rejectRef.current = (error) => {
        finish();
        originalReject(error);
      };

      executeIssuedRef.current = false;
    });
  }, []);

  useEffect(() => {
    if (!isChecking || !isWidgetReady || executeIssuedRef.current) return;
    executeIssuedRef.current = true;
    widgetRef.current?.reset();
    widgetRef.current?.execute();
  }, [isChecking, isWidgetReady]);

  const settle = useCallback((token: string | null, error?: Error) => {
    setIsChecking(false);
    const resolve = resolveRef.current;
    const reject = rejectRef.current;
    resolveRef.current = null;
    rejectRef.current = null;
    executeIssuedRef.current = false;
    if (error) reject?.(error);
    else if (token) resolve?.(token);
    else reject?.(new Error('Your security check expired. Please try again.'));
  }, []);

  // The check never appeared: without this the pack stage stayed covered for two minutes.
  useEffect(() => {
    if (!isChecking || isWidgetReady) return;
    const timer = window.setTimeout(
      () => settle(null, new Error(BLOCKED_MESSAGE)),
      CHALLENGE_LOAD_MS,
    );
    return () => window.clearTimeout(timer);
  }, [isChecking, isWidgetReady, settle]);

  useEffect(() => () => rejectRef.current?.(new Error('The security check was cancelled.')), []);

  return (
    <ChallengeContext.Provider value={{ requestTurnstileToken }}>
      <div className="relative">
        {children}
        {isTurnstileConfigured ? (
          <div
            className={
              isChecking
                ? 'absolute inset-0 z-[100] grid place-items-center bg-slate-950/70 p-4 backdrop-blur-sm'
                : 'pointer-events-none fixed left-[-10000px] top-0 h-px w-px overflow-hidden'
            }
            aria-live="polite"
          >
            {isChecking ? (
              <section
                aria-label="Pack opening security check"
                className="panel flex w-full max-w-md flex-col items-center gap-3 p-6 text-center shadow-2xl"
              >
                <p role="status" className="text-sm text-ink-secondary">
                  Quick security check after several pack openings.
                </p>
                <div
                  className={
                    isTurnstileTestKey
                      ? 'pointer-events-none fixed left-[-10000px] top-0 h-px w-px overflow-hidden'
                      : 'min-h-16'
                  }
                >
                  <Turnstile
                    ref={widgetRef}
                    siteKey={TURNSTILE_SITE_KEY}
                    options={{
                      theme: 'dark',
                      appearance: 'interaction-only',
                      execution: 'execute',
                      action: 'pack_open',
                    }}
                    scriptOptions={{
                      onError: () => settle(null, new Error(BLOCKED_MESSAGE)),
                    }}
                    onWidgetLoad={() => {
                      setIsWidgetReady(true);
                    }}
                    onSuccess={(token) => settle(token)}
                    onExpire={() => settle(null)}
                    onError={() =>
                      settle(
                        null,
                        new Error('We couldn’t complete the security check. Please try again.'),
                      )
                    }
                  />
                </div>
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </ChallengeContext.Provider>
  );
}

export function useTurnstileChallenge() {
  const context = useContext(ChallengeContext);
  if (!context) {
    return { requestTurnstileToken: unavailableChallenge };
  }
  return context;
}
