/**
 * components/auth-form.tsx
 * ---------------------------------------------------------------------------
 * Shared sign-in / sign-up form.
 *
 * One component with a `mode` prop rather than two near-identical pages, so
 * validation rules and error rendering cannot drift apart.
 *
 * Sign-in delegates to NextAuth's `signIn('credentials')`, which posts to
 * `/api/auth/callback` and sets the session cookie. Sign-up calls
 * `/api/auth/register` directly and then performs the same `signIn`, so a new
 * user lands already authenticated instead of being bounced to the login form.
 */

'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { getProviders, signIn } from 'next-auth/react';

import { BOOSTER_CAP } from '@/lib/boosters';
import {
  friendInviteOf,
  inviteLine,
  signInLine,
  SIGN_IN_THROTTLED,
  SIGN_IN_UNAVAILABLE,
} from '@/lib/auth-entry';
import { SELLER } from '@/lib/legal';
import { likelyEmail } from '@/lib/email-typo';
import { suspensionMessage } from '@/lib/moderation';
import { isInAppBrowser } from '@/lib/platform';
import { markFreshLogin } from '@/lib/pwa';
import { currentSource, withSource } from '@/lib/visit-memory';
import { AlertCircle, Loader2 } from 'lucide-react';

import { registerErrors, type RegisterField } from '@/lib/register-input';
import { parseUsername } from '@/lib/username';

import { isTurnstileConfigured, TurnstileWidget } from './turnstile-widget';
import { useEarlyTyping } from './use-early-typing';

export type AuthMode = 'login' | 'register';

interface AuthFormProps {
  mode: AuthMode;
  onModeChange?: (mode: AuthMode) => void;
  /** Cards from a first pack opened without an account, waiting for a new one. */
  guestCards?: number;
  /** The player whose link brought them here. */
  inviter?: string | null;
}

/**
 * Same-origin callback guard: only absolute app paths (`/pack`, …) are
 * honoured. Anything else (absolute URLs, protocol-relative `//evil`,
 * blank) falls back to the pack stage, so a crafted
 * `/login?callbackUrl=https://evil…` link cannot bounce a fresh session
 * off-site after sign-in.
 */
export function safeCallbackUrl(raw: string | null | undefined): string {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return '/pack';
  // Browsers read a backslash as a slash, so `/\evil.com` would leave the
  // site; control characters can hide the same trick. Reject both, then
  // resolve the path and keep it only if it stays on this origin.
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f]/.test(raw)) return '/pack';
  try {
    const base = 'https://wiki-decks.invalid';
    const resolved = new URL(raw, base);
    if (resolved.origin !== base) return '/pack';
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return '/pack';
  }
}

/** What the server says of a name being typed; anything else waits for the form to be sent. */
type NameState = 'available' | 'taken' | 'blocked';

const NAME_REFUSED = {
  taken: 'That username is already taken.',
  blocked: 'This username contains a word that is not allowed.',
};

/**
 * Checks the name once the player stops typing, so a taken one is known before
 * the form is sent. Silent when the answer does not come: sending checks again.
 */
function useNameState(username: string, active: boolean): NameState | null {
  const name = username.trim();
  const [answer, setAnswer] = useState<{ name: string; state: NameState } | null>(null);
  useEffect(() => {
    if (!active || !parseUsername(name).ok) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetch(`/api/auth/username-available?u=${encodeURIComponent(name)}`, {
        signal: controller.signal,
        cache: 'no-store',
      })
        .then(async (response) => {
          if (!response.ok) return;
          const { state } = (await response.json()) as { state?: unknown };
          if (state === 'available' || state === 'taken' || state === 'blocked') {
            setAnswer({ name, state });
          }
        })
        .catch(() => undefined);
    }, 450);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [name, active]);
  return active && answer?.name === name ? answer.state : null;
}

/** Said only after a right password, or by Google: nobody else learns that an account is suspended. */
function suspendedLine(code: string | null | undefined): string | null {
  const line = suspensionMessage(code);
  return line && `${line} To answer, write to ${SELLER.contactEmail}.`;
}

export function AuthForm(props: AuthFormProps) {
  return <AuthFormFor {...props} address={useSearchParams()} />;
}

/** How long the way into the game waits for the friendship: its page has the button too. */
const BEFRIEND_MS = 4000;

/** They came from a friend's own link to join them: no second tap to become friends. */
async function befriendInviter(callbackUrl: string) {
  const invite = friendInviteOf(callbackUrl);
  if (!invite) return;
  await Promise.race([
    fetch('/api/friends/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: invite.userId, invite: invite.code }),
    }).catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, BEFRIEND_MS)),
  ]);
}

/** The same for an address the caller read: `useSearchParams` leaves a ready-made page's form out. */
export function AuthFormFor({
  mode,
  onModeChange,
  guestCards,
  inviter,
  address: searchParams,
}: AuthFormProps & { address: Pick<URLSearchParams, 'get'> }) {
  const wanted = safeCallbackUrl(searchParams.get('callbackUrl'));
  // Straight to the cards they just chose to keep, or to the friend who invited them.
  const callbackUrl = guestCards && !inviteLine(wanted) ? '/collection' : wanted;
  // The form falls back to a page of its own when nobody asked for one.
  const reason = guestCards
    ? 'These cards go to a new account only. Sign in to play with your own.'
    : searchParams.get('callbackUrl')
      ? signInLine(callbackUrl)
      : null;

  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [packReminders, setPackReminders] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const ready = useEarlyTyping(formRef, {
    email: setEmail,
    username: setUsername,
    password: setPassword,
  });
  const [error, setError] = useState<string | null>(
    searchParams.get('error') === 'google'
      ? 'Google sign-in did not finish. Try again, or use an email and password.'
      : suspendedLine(searchParams.get('error')),
  );
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<RegisterField, string>>>({});
  // Their email has an account: signing in is one tap away.
  const [emailTaken, setEmailTaken] = useState(false);
  // Looked at once they leave the field: half an address always looks wrong.
  const [meantEmail, setMeantEmail] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // The email of an account request whose answer never came, or whose sign-in failed: the
  // account may exist, so the next try signs in first instead of saying the email is taken.
  const maybeCreated = useRef<string | null>(null);
  // Single-use bot token for registration. Bumped after a rejected attempt
  // so the next try solves a fresh challenge.
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileSignal, setTurnstileSignal] = useState(0);
  // OAuth providers are read from NextAuth itself, so the Google button
  // appears exactly when the server configured the provider - no public
  // env var to keep in sync across deployments.
  const [googleOffered, setGoogleOffered] = useState(false);
  const [googlePending, setGooglePending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getProviders()
      .then((providers) => {
        if (!cancelled) setGoogleOffered(providers !== null && 'google' in providers);
      })
      .catch(() => {
        // Auth API unreachable: credentials form still works below.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Switching between the two forms keeps what was typed, not the old errors.
  const [shownMode, setShownMode] = useState(mode);
  if (shownMode !== mode) {
    setShownMode(mode);
    setError(null);
    setFieldErrors({});
    setEmailTaken(false);
    setMeantEmail(null);
    setTurnstileToken(null);
  }

  const isRegister = mode === 'register';
  const nameState = useNameState(username, isRegister);
  const nameRefused =
    nameState === 'taken' || nameState === 'blocked' ? NAME_REFUSED[nameState] : undefined;

  /** An error is about what was typed then: changing it takes the error away. */
  function edit(field: RegisterField, value: string) {
    ({ email: setEmail, username: setUsername, password: setPassword })[field](value);
    setFieldErrors(({ [field]: _gone, ...others }) => others);
    if (field === 'email') {
      setEmailTaken(false);
      setMeantEmail(null);
    }
  }
  const botCheckPassed = !isRegister || !isTurnstileConfigured || turnstileToken !== null;

  async function handleGoogle() {
    setError(null);
    // Google refuses sign-ins from the browsers inside Instagram, TikTok and
    // the like, with an error page that leads nowhere.
    if (isInAppBrowser(navigator.userAgent)) {
      setError(
        guestCards
          ? // Another browser would not have their cards.
            'Google sign-in does not work inside this app. Use an email and password to keep your cards.'
          : `Google sign-in does not work inside this app. Open ${window.location.host} in your browser, or use an email and password.`,
      );
      return;
    }
    setGooglePending(true);
    try {
      // Full redirect: Google's consent screen lives off-site, so there is
      // no `redirect: false` variant - NextAuth lands back on callbackUrl.
      // Stamp first: the tab survives the round trip, so the install sheet
      // still fires once for this login. Newcomers are asked after a pack.
      if (!isRegister) markFreshLogin();
      await signIn('google', { callbackUrl: withSource(callbackUrl) });
    } catch {
      setError('Something went wrong. Please try again.');
      setGooglePending(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    // A typo is caught here, before the single-use security check is spent.
    // After a try whose answer never came, the name may be taken by this very account.
    const mine = maybeCreated.current === email.trim().toLowerCase();
    const wrong = isRegister
      ? {
          ...(nameRefused && !mine ? { username: nameRefused } : {}),
          ...registerErrors({ email, username, password }),
        }
      : email.trim() && !email.includes('@')
        ? { email: 'Sign in with your email, not your username.' }
        : {};
    setFieldErrors(wrong);
    setEmailTaken(false);
    const firstWrong = (['email', 'username', 'password'] as const).find((field) => wrong[field]);
    if (firstWrong) {
      document.getElementById(firstWrong)?.focus();
      return;
    }
    setPending(true);

    const enter = () =>
      signIn('credentials', {
        email,
        password,
        redirect: false,
        // NextAuth requires a trusted origin for credential sign-in from the
        // browser; this is the documented value when not running on Vercel.
        callbackUrl,
      });

    try {
      let result = isRegister && mine ? await enter() : undefined;

      if (isRegister && (!result || result.error)) {
        maybeCreated.current = email.trim().toLowerCase();
        const response = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email,
            username,
            password,
            turnstileToken,
            source: currentSource(),
            packReminders,
          }),
        });

        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
          field?: string;
        };

        if (!response.ok) {
          // A refusal is an answer: nothing was created. A server error says nothing.
          if (response.status < 500) maybeCreated.current = null;
          const message = data.error ?? 'Could not create your account.';
          if (data.field === 'email' || data.field === 'username' || data.field === 'password') {
            setFieldErrors({ [data.field]: message });
            setEmailTaken(data.field === 'email' && response.status === 409);
            document.getElementById(data.field)?.focus();
          } else {
            setError(message);
          }
          // A spent or rejected token never works twice: fresh challenge.
          setTurnstileSignal((signal) => signal + 1);
          return;
        }
        result = undefined;
      }

      result ??= await enter();

      if (result?.error) {
        // Deliberately vague: the server returns the same message for an
        // unknown account and a wrong password so this form cannot be used to
        // discover which emails are registered.
        setError(
          suspendedLine(result.error) ??
            (result.error === SIGN_IN_THROTTLED
              ? 'Too many attempts. Wait 15 minutes and try again.'
              : isRegister || result.error === SIGN_IN_UNAVAILABLE
                ? 'Could not sign you in. Please try again.'
                : 'Invalid email or password.'),
        );
        return;
      }

      // Full navigation, not router.push: a client-side transition flips
      // useSession() (and AppShell's sidebar with it) before the new
      // route's content has loaded, flashing the signed-in nav over the
      // still-mounted landing page.
      // Credentials success: the install sheet fires once for this login, but not over the cards
      // a newcomer just kept: they are asked after a pack.
      if (!isRegister) markFreshLogin();
      else await befriendInviter(callbackUrl);
      window.location.assign(callbackUrl);
    } catch {
      setError('Something went wrong. Please try again.');
      // The request may have spent the security check even though no answer came back.
      setTurnstileSignal((signal) => signal + 1);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="panel mx-auto w-full max-w-md p-6">
      <h2 className="text-xl font-semibold text-ink">
        {isRegister ? 'Create your account' : 'Sign in'}
      </h2>
      {isRegister ? (
        <p className="mt-1 text-sm text-ink-muted">
          {guestCards
            ? `Your ${guestCards} cards go to this account, and ${BOOSTER_CAP - 1} more packs are ready to open.`
            : (inviteLine(callbackUrl, inviter) ??
              'New accounts start with 10 packs. Earn WikiCoins through play.')}
        </p>
      ) : reason ? (
        <p className="mt-1 text-sm text-ink-muted">{reason}</p>
      ) : null}

      <form
        ref={formRef}
        method="post"
        onSubmit={handleSubmit}
        className="mt-6 space-y-4"
        noValidate
      >
        <Field
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(value) => edit('email', value)}
          onBlur={() => setMeantEmail(isRegister ? likelyEmail(email) : null)}
          error={fieldErrors.email}
        />
        {meantEmail && !emailTaken ? (
          <button
            type="button"
            onClick={() => edit('email', meantEmail)}
            className="!mt-1 text-left text-xs font-semibold text-ink-accent hover:underline"
          >
            Did you mean {meantEmail}?
          </button>
        ) : null}
        {emailTaken && onModeChange ? (
          <button
            type="button"
            onClick={() => onModeChange('login')}
            className="!mt-1 text-xs font-semibold text-ink-accent hover:underline"
          >
            Sign in with this email
          </button>
        ) : null}

        {isRegister ? (
          <Field
            id="username"
            label="Username"
            type="text"
            autoComplete="username"
            required
            value={username}
            onChange={(value) => edit('username', value)}
            error={fieldErrors.username ?? nameRefused}
            hint={
              nameState === 'available'
                ? 'This username is free.'
                : '3-24 characters: letters, numbers, underscores or hyphens.'
            }
          />
        ) : null}

        <Field
          id="password"
          label="Password"
          type="password"
          autoComplete={isRegister ? 'new-password' : 'current-password'}
          required
          value={password}
          onChange={(value) => edit('password', value)}
          error={fieldErrors.password}
          {...(isRegister ? { hint: 'At least 8 characters.' } : {})}
        />

        {isRegister ? null : (
          <p className="-mt-2 text-right text-xs">
            <Link
              href={
                searchParams.get('callbackUrl')
                  ? `/forgot-password?callbackUrl=${encodeURIComponent(callbackUrl)}`
                  : '/forgot-password'
              }
              className="text-ink-accent hover:underline"
            >
              Forgot your password?
            </Link>
          </p>
        )}

        {isRegister ? (
          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-ink-secondary">
            <input
              type="checkbox"
              checked={packReminders}
              onChange={(event) => setPackReminders(event.target.checked)}
              className="h-4 w-4 shrink-0 accent-blue-600"
            />
            Email me when free packs are waiting
          </label>
        ) : null}

        {isRegister && isTurnstileConfigured ? (
          <TurnstileWidget onVerify={setTurnstileToken} resetSignal={turnstileSignal} />
        ) : null}

        {error ? (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-200"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            {error}
          </p>
        ) : null}

        {isRegister ? (
          <p className="text-[11px] leading-relaxed text-ink-muted">
            By creating an account you accept the{' '}
            <Link
              href="/legal/terms"
              prefetch={false}
              target="_blank"
              className="text-ink-accent hover:underline"
            >
              Terms
            </Link>{' '}
            and acknowledge the{' '}
            <Link
              href="/legal/privacy"
              prefetch={false}
              target="_blank"
              className="text-ink-accent hover:underline"
            >
              Privacy Policy
            </Link>
            .
          </p>
        ) : null}

        <button
          type="submit"
          disabled={!ready || pending || !botCheckPassed}
          className="btn-primary w-full"
          title={botCheckPassed ? undefined : 'Complete the security check to continue'}
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          {pending ? 'Please wait…' : isRegister ? 'Create account' : 'Sign in'}
        </button>
      </form>

      {googleOffered ? (
        <>
          <div className="my-5 flex items-center gap-3" aria-hidden>
            <span className="h-px flex-1 bg-surface-border" />
            <span className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
              or
            </span>
            <span className="h-px flex-1 bg-surface-border" />
          </div>
          <button
            type="button"
            onClick={() => void handleGoogle()}
            disabled={googlePending}
            className="btn-ghost w-full"
          >
            {googlePending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <GoogleMark />
            )}
            {googlePending ? 'Redirecting…' : 'Continue with Google'}
          </button>
        </>
      ) : null}

      <p className="mt-5 text-center text-sm text-ink-muted">
        {isRegister ? 'Already have an account? ' : 'New here? '}
        {onModeChange ? (
          <button
            type="button"
            disabled={pending || googlePending}
            onClick={() => onModeChange(isRegister ? 'login' : 'register')}
            className="text-ink-accent hover:underline disabled:opacity-50"
          >
            {isRegister ? 'Sign in' : 'Create an account'}
          </button>
        ) : (
          <Link
            href={isRegister ? '/login' : '/register'}
            className="text-ink-accent hover:underline"
          >
            {isRegister ? 'Sign in' : 'Create an account'}
          </Link>
        )}
      </p>
    </div>
  );
}

/** Multicolour "G" mark for the Google button (inline SVG, no asset fetch). */
function GoogleMark() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.9-.1-1.5-.3-2.3H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l-.1.1 3.5 2.7.2.1c2.2-2 3.8-5 3.8-8.7z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.8-2.9c-1 .7-2.4 1.2-4.1 1.2-3.1 0-5.8-2.1-6.8-5l-.1.1-3.6 2.8v.1C3.5 21.4 7.5 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.2-1.7.4-2.4l-.1-.1-3.6-2.8-.1.1C.5 8.6 0 10.2 0 12s.5 3.4 1.4 4.9l3.8-2.5z"
      />
      <path
        fill="#EA4335"
        d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.5 0 3.5 2.6 1.4 6.7l3.8 2.9c1-2.9 3.6-4.9 6.8-4.9z"
      />
    </svg>
  );
}

interface FieldProps {
  id: string;
  label: string;
  type: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  autoComplete: string;
  required?: boolean;
  hint?: string;
  error?: string | undefined;
}

function Field({
  id,
  label,
  type,
  value,
  onChange,
  onBlur,
  autoComplete,
  required,
  hint,
  error,
}: FieldProps) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1 block text-xs font-medium uppercase tracking-wider text-ink-muted"
      >
        {label}
      </label>
      <input
        id={id}
        name={id}
        type={type}
        value={value}
        required={required}
        autoComplete={autoComplete}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 aria-[invalid=true]:border-red-500"
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} aria-live="polite" className="mt-1 text-xs text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
