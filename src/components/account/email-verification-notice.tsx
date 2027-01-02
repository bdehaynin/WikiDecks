'use client';

/**
 * components/account/email-verification-notice.tsx
 * ---------------------------------------------------------------------------
 * Settings line under the account tiles: "confirmed", or buttons to send a new
 * confirmation link and to correct a mistyped address.
 */

import { useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, MailWarning } from 'lucide-react';

import { ApiError, changeEmail, errorMessage, resendVerificationEmail } from '@/lib/api-client';
import { useStreamingMode } from '@/lib/settings';

export function EmailVerificationNotice({
  verified,
  email,
  onChanged,
}: {
  verified: boolean | undefined;
  email: string;
  onChanged: () => void;
}) {
  const [changing, setChanging] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (verified === undefined) return null;
  if (verified) {
    return (
      <p className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
        Email confirmed
      </p>
    );
  }

  async function resend() {
    setPending(true);
    setMessage(null);
    try {
      const result = await resendVerificationEmail();
      setMessage(
        result.alreadyVerified
          ? 'Your email is already confirmed.'
          : result.sent
            ? 'Confirmation link sent. Check your inbox (and spam folder).'
            : 'We could not send the email right now. Please try again later.',
      );
    } catch (cause) {
      setMessage(errorMessage(cause, 'Could not send the email.'));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
      <p className="flex min-w-0 flex-1 basis-60 items-start gap-2 max-sm:basis-full">
        <MailWarning className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        Confirm your email so you can recover your account if you lose your password.
      </p>
      {changing ? null : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void resend()}
            disabled={pending}
            className="btn-ghost px-2 py-1 text-xs"
          >
            {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
            Send confirmation link
          </button>
          <button
            type="button"
            onClick={() => {
              setMessage(null);
              setChanging(true);
            }}
            className="btn-ghost px-2 py-1 text-xs"
          >
            Wrong address?
          </button>
        </div>
      )}
      {changing ? (
        <ChangeEmailForm
          email={email}
          onCancel={() => setChanging(false)}
          onDone={(line) => {
            setChanging(false);
            setMessage(line);
            onChanged();
          }}
        />
      ) : null}
      {message ? (
        <p role="status" className="w-full text-amber-700 dark:text-amber-100">
          {message}
        </p>
      ) : null}
    </div>
  );
}

const INPUT =
  'w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 aria-[invalid=true]:border-red-500';

/** The password is asked so that a borrowed phone cannot take the account away. */
function ChangeEmailForm({
  email,
  onCancel,
  onDone,
}: {
  email: string;
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const [streaming] = useStreamingMode();
  // Streaming mode hides the address everywhere else on the page too.
  const [value, setValue] = useState(streaming ? '' : email);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; field?: string } | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const saved = await changeEmail(value.trim(), password);
      const shown = streaming ? 'your new address' : saved.email;
      onDone(
        saved.sent
          ? `We sent a confirmation link to ${shown}.`
          : `${streaming ? 'Your email is changed' : `Your email is now ${saved.email}`}. We could not send the link yet, so ask for it again later.`,
      );
    } catch (cause) {
      setError({
        text: errorMessage(cause, 'Could not change your email. Try again.'),
        ...(cause instanceof ApiError && cause.body?.field ? { field: cause.body.field } : {}),
      });
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} noValidate className="grid w-full gap-2 pt-1 sm:grid-cols-2">
      <label className="grid gap-1">
        Your email
        <input
          type="email"
          name="email"
          autoComplete="email"
          autoFocus
          value={value}
          onChange={(event) => setValue(event.target.value)}
          aria-invalid={error?.field === 'email' ? true : undefined}
          aria-describedby={error ? 'change-email-error' : undefined}
          className={INPUT}
        />
      </label>
      <label className="grid gap-1">
        Your password
        <input
          type="password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          aria-invalid={error?.field === 'password' ? true : undefined}
          aria-describedby={error ? 'change-email-error' : undefined}
          className={INPUT}
        />
      </label>
      {error ? (
        <p
          id="change-email-error"
          role="alert"
          className="text-red-700 dark:text-red-300 sm:col-span-2"
        >
          {error.text}
        </p>
      ) : null}
      <div className="flex gap-2 sm:col-span-2">
        <button
          type="submit"
          disabled={busy || !password}
          className="btn-primary px-3 py-1.5 text-xs"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
          Save and send the link
        </button>
        <button type="button" onClick={onCancel} className="btn-ghost px-3 py-1.5 text-xs">
          Cancel
        </button>
      </div>
    </form>
  );
}
