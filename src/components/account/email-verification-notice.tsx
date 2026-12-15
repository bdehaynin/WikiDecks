'use client';

/**
 * components/account/email-verification-notice.tsx
 * ---------------------------------------------------------------------------
 * Settings line under the account tiles: "confirmed" or a button to send a
 * new confirmation link.
 */

import { useState } from 'react';
import { CheckCircle2, Loader2, MailWarning } from 'lucide-react';

import { errorMessage, resendVerificationEmail } from '@/lib/api-client';

export function EmailVerificationNotice({ verified }: { verified: boolean | undefined }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (verified === undefined) return null;
  if (verified) {
    return (
      <p className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
        Email confirmed: you can reset your password by email.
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
      <MailWarning className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-[12rem] flex-1">
        Confirm your email so you can recover your account if you lose your password.
      </span>
      <button
        type="button"
        onClick={() => void resend()}
        disabled={pending}
        className="btn-ghost px-2 py-1 text-xs"
      >
        {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
        Send confirmation link
      </button>
      {message ? (
        <p role="status" className="w-full text-amber-700 dark:text-amber-100">
          {message}
        </p>
      ) : null}
    </div>
  );
}
