'use client';

/**
 * components/account/account-link-form.tsx
 * ---------------------------------------------------------------------------
 * The three emailed-account screens: ask for a reset link, choose a new
 * password from a link, and confirm an email address from a link.
 */

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';

import {
  ApiError,
  errorMessage,
  requestPasswordReset,
  resetPassword,
  verifyEmail,
} from '@/lib/api-client';
import { useEarlyTyping } from '@/components/use-early-typing';

/** Mirrors PASSWORD_MIN_LENGTH in lib/auth/password.ts (server-only: node:crypto). */
const PASSWORD_MIN_LENGTH = 8;

const INPUT_CLASS =
  'w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500';

function Frame({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <div className="panel mx-auto mt-6 w-full max-w-md p-6">
      <h1 className="text-xl font-semibold text-ink">{title}</h1>
      {intro ? <p className="mt-1 text-sm text-ink-muted">{intro}</p> : null}
      <div className="mt-6 space-y-4">{children}</div>
    </div>
  );
}

function ErrorLine({ message }: { message: string }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-200"
    >
      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      {message}
    </p>
  );
}

function SuccessLine({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-200"
    >
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

function BackToSignIn() {
  // The page the player asked for before signing in; the sign-in form checks it.
  const [href, setHref] = useState('/login');
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('callbackUrl');
    if (asked) setHref(`/login?callbackUrl=${encodeURIComponent(asked)}`);
  }, []);
  return (
    <p className="text-center text-sm text-ink-muted">
      <Link href={href} className="text-ink-accent hover:underline">
        Back to sign in
      </Link>
    </p>
  );
}

export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  useEarlyTyping(formRef, { email: setEmail });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      await requestPasswordReset(email.trim());
      setDone(true);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not send the email. Please try again.'));
    } finally {
      setPending(false);
    }
  }

  return (
    <Frame title="Forgot your password?">
      {done ? (
        <SuccessLine>
          If an account uses {email.trim()}, a reset link is on its way. It works once and expires
          in 1 hour. Check your spam folder if it does not arrive.
        </SuccessLine>
      ) : (
        <form ref={formRef} method="post" onSubmit={submit} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor="email"
              className="mb-1 block text-xs font-medium uppercase tracking-wider text-ink-muted"
            >
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          {error ? <ErrorLine message={error} /> : null}
          <button type="submit" disabled={pending || !email.trim()} className="btn-primary w-full">
            {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {pending ? 'Sending…' : 'Send reset link'}
          </button>
        </form>
      )}
      <BackToSignIn />
    </Frame>
  );
}

export function ResetPasswordForm({ expired = false }: { expired?: boolean }) {
  const token = useSearchParams().get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  useEarlyTyping(formRef, { password: setPassword, confirm: setConfirm });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setPending(true);
    try {
      await resetPassword(token, password);
      // This browser may still be signed in, perhaps to another account, and
      // "Back to sign in" would open the game with that session.
      await signOut({ redirect: false }).catch(() => undefined);
      setDone(true);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not change your password. Please try again.'));
    } finally {
      setPending(false);
    }
  }

  if (!token || expired) {
    return (
      <Frame title="Reset your password">
        <ErrorLine
          message={
            token
              ? 'This reset link is invalid or has expired.'
              : 'This page needs the link from your reset email.'
          }
        />
        <p className="text-center text-sm text-ink-muted">
          <Link href="/forgot-password" className="text-ink-accent hover:underline">
            Ask for a new link
          </Link>
        </p>
      </Frame>
    );
  }

  return (
    <Frame title="Choose a new password" intro={`At least ${PASSWORD_MIN_LENGTH} characters.`}>
      {done ? (
        <>
          <SuccessLine>Your password has been changed.</SuccessLine>
          <BackToSignIn />
        </>
      ) : (
        <form ref={formRef} method="post" onSubmit={submit} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor="password"
              className="mb-1 block text-xs font-medium uppercase tracking-wider text-ink-muted"
            >
              New password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label
              htmlFor="confirm"
              className="mb-1 block text-xs font-medium uppercase tracking-wider text-ink-muted"
            >
              Repeat new password
            </label>
            <input
              id="confirm"
              name="confirm"
              type="password"
              autoComplete="new-password"
              required
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          {error ? <ErrorLine message={error} /> : null}
          {error && /expired|invalid/i.test(error) ? (
            <p className="text-center text-sm text-ink-muted">
              <Link href="/forgot-password" className="text-ink-accent hover:underline">
                Ask for a new link
              </Link>
            </p>
          ) : null}
          <button
            type="submit"
            disabled={pending || !password || !confirm}
            className="btn-primary w-full"
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {pending ? 'Saving…' : 'Save new password'}
          </button>
        </form>
      )}
    </Frame>
  );
}

export function VerifyEmailPanel() {
  const token = useSearchParams().get('token') ?? '';
  const [pending, setPending] = useState(Boolean(token));
  const [error, setError] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);
  const started = useRef(false);

  async function confirm() {
    setError(null);
    setPending(true);
    try {
      const result = await verifyEmail(token);
      setVerifiedEmail(result.email);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not confirm your email. Please try again.'));
      // A dead link stays dead; only a network or server hiccup is worth retrying.
      setCanRetry(!(cause instanceof ApiError && cause.status === 400));
    } finally {
      setPending(false);
    }
  }

  // The click on the email's button is the confirmation: no second click here.
  // The ref keeps React's development double effect from sending it twice.
  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    void confirm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  if (!token) {
    return (
      <Frame title="Confirm your email">
        <ErrorLine message="This page needs the link from your confirmation email. You can send a new one from Settings." />
      </Frame>
    );
  }

  if (verifiedEmail) {
    return (
      <Frame title="Email confirmed">
        <SuccessLine>{verifiedEmail} is confirmed. Thank you!</SuccessLine>
        <p className="text-center text-sm text-ink-muted">
          <Link href="/pack" className="text-ink-accent hover:underline">
            Go to WikiDecks
          </Link>
        </p>
      </Frame>
    );
  }

  if (pending) {
    return (
      <Frame title="Confirm your email">
        <p role="status" className="flex items-center justify-center gap-2 text-sm text-ink-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Confirming your email…
        </p>
      </Frame>
    );
  }

  return (
    <Frame title="Confirm your email">
      {error ? <ErrorLine message={error} /> : null}
      {canRetry ? (
        <button type="button" onClick={() => void confirm()} className="btn-primary w-full">
          Try again
        </button>
      ) : (
        <p className="text-center text-sm text-ink-muted">
          <Link href="/settings" className="text-ink-accent hover:underline">
            Open Settings
          </Link>
        </p>
      )}
    </Frame>
  );
}
