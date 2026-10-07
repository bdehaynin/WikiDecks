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

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { AlertCircle, Loader2 } from 'lucide-react';

import { isTurnstileConfigured, TurnstileWidget } from './turnstile-widget';

export type AuthMode = 'login' | 'register';

interface AuthFormProps {
  mode: AuthMode;
}

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get('callbackUrl') ?? '/collection';

  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // Single-use bot token for registration. Bumped after a rejected attempt
  // so the next try solves a fresh challenge.
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileSignal, setTurnstileSignal] = useState(0);

  const isRegister = mode === 'register';
  const botCheckPassed = !isRegister || !isTurnstileConfigured || turnstileToken !== null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);

    try {
      if (isRegister) {
        const response = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, username, password, turnstileToken }),
        });

        const data = (await response.json()) as { error?: string };

        if (!response.ok) {
          setError(data.error ?? 'Could not create your account.');
          // A spent or rejected token never works twice: fresh challenge.
          setTurnstileSignal((signal) => signal + 1);
          return;
        }
      }

      const result = await signIn('credentials', {
        email,
        password,
        redirect: false,
        // NextAuth requires a trusted origin for credential sign-in from the
        // browser; this is the documented value when not running on Vercel.
        callbackUrl,
      });

      if (result?.error) {
        // Deliberately vague: the server returns the same message for an
        // unknown account and a wrong password so this form cannot be used to
        // discover which emails are registered.
        setError(
          isRegister ? 'Could not sign you in. Please try again.' : 'Invalid email or password.',
        );
        return;
      }

      router.push(callbackUrl);
      router.refresh();
    } catch {
      setError('Something went wrong. Please try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="panel mx-auto w-full max-w-md p-6">
      <h1 className="text-xl font-semibold text-white">
        {isRegister ? 'Create your account' : 'Sign in'}
      </h1>
      <p className="mt-1 text-sm text-slate-400">
        {isRegister
          ? 'New accounts start with 1,000 coins — enough for a Frontier Pack.'
          : 'Collect cards generated from English Wikipedia.'}
      </p>

      <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
        <Field
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={setEmail}
        />

        {isRegister ? (
          <Field
            id="username"
            label="Username"
            type="text"
            autoComplete="username"
            required
            value={username}
            onChange={setUsername}
            hint="3-24 characters: letters, numbers, underscores or hyphens."
          />
        ) : null}

        <Field
          id="password"
          label="Password"
          type="password"
          autoComplete={isRegister ? 'new-password' : 'current-password'}
          required
          value={password}
          onChange={setPassword}
          {...(isRegister ? { hint: 'At least 8 characters.' } : {})}
        />

        {isRegister && isTurnstileConfigured ? (
          <TurnstileWidget onVerify={setTurnstileToken} resetSignal={turnstileSignal} />
        ) : null}

        {error ? (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={pending || !botCheckPassed}
          className="btn-primary w-full"
          title={botCheckPassed ? undefined : 'Complete the challenge above first'}
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          {pending ? 'Please wait…' : isRegister ? 'Create account' : 'Sign in'}
        </button>
      </form>

      <p className="mt-5 text-center text-sm text-slate-400">
        {isRegister ? (
          <>
            Already have an account?{' '}
            <Link href="/login" className="text-blue-400 hover:text-blue-300">
              Sign in
            </Link>
          </>
        ) : (
          <>
            New here?{' '}
            <Link href="/register" className="text-blue-400 hover:text-blue-300">
              Create an account
            </Link>
          </>
        )}
      </p>
    </div>
  );
}

interface FieldProps {
  id: string;
  label: string;
  type: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  required?: boolean;
  hint?: string;
}

function Field({ id, label, type, value, onChange, autoComplete, required, hint }: FieldProps) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1 block text-xs font-medium uppercase tracking-wider text-slate-400"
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
        className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
      />
      {hint ? <p className="mt-1 text-[11px] text-slate-500">{hint}</p> : null}
    </div>
  );
}
