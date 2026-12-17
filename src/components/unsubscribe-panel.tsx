'use client';

/**
 * components/unsubscribe-panel.tsx
 * ---------------------------------------------------------------------------
 * The page an email's "Unsubscribe" link opens. Works signed out: the token
 * in the link identifies the player. Nothing changes until a button is
 * pressed, so link scanners that open the page do not unsubscribe anyone.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';

import {
  EMAIL_PREFERENCE_KEYS,
  EMAIL_PREFERENCE_LABELS,
  isEmailNoticeKind,
} from '@/lib/email-preferences';

export function UnsubscribePanel() {
  const params = useSearchParams();
  const token = params.get('t') ?? '';
  const rawKind = params.get('k');
  const kind = isEmailNoticeKind(rawKind) ? rawKind : null;
  const [pending, setPending] = useState<'ONE' | 'ALL' | null>(null);
  const [done, setDone] = useState<'ONE' | 'ALL' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const label = kind ? EMAIL_PREFERENCE_LABELS[EMAIL_PREFERENCE_KEYS[kind]].label : null;

  async function unsubscribe(scope: 'ONE' | 'ALL') {
    setPending(scope);
    setError(null);
    try {
      const response = await fetch('/api/email/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ t: token, k: scope === 'ALL' ? 'ALL' : kind }),
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? 'Could not update your email settings.');
      setDone(scope);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update your email settings.');
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="panel mx-auto mt-6 w-full max-w-md p-6">
      <h1 className="text-xl font-semibold text-ink">Email settings</h1>
      <div className="mt-6 space-y-4">
        {!token ? (
          <ErrorLine message="This page needs the link from a WikiDecks email. You can change every email in Settings." />
        ) : done ? (
          <p
            role="status"
            className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-200"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              {done === 'ALL'
                ? 'You will not get any more notification emails from WikiDecks.'
                : `You will not get any more "${label}" emails.`}{' '}
              You can turn them back on in Settings.
            </span>
          </p>
        ) : (
          <>
            <p className="text-sm text-ink-muted">
              {label
                ? `Stop getting "${label}" emails from WikiDecks?`
                : 'Stop getting notification emails from WikiDecks?'}{' '}
              Account emails, such as password resets, still arrive when you ask for them.
            </p>
            {error ? <ErrorLine message={error} /> : null}
            {kind ? (
              <button
                type="button"
                className="btn-primary w-full"
                disabled={pending !== null}
                onClick={() => void unsubscribe('ONE')}
              >
                {pending === 'ONE' ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : null}
                Unsubscribe from these emails
              </button>
            ) : null}
            <button
              type="button"
              className={kind ? 'btn-ghost w-full' : 'btn-primary w-full'}
              disabled={pending !== null}
              onClick={() => void unsubscribe('ALL')}
            >
              {pending === 'ALL' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              Unsubscribe from all notification emails
            </button>
          </>
        )}
        <p className="text-center text-sm text-ink-muted">
          <Link href="/settings" className="text-blue-400 hover:text-blue-300">
            Open Settings
          </Link>
        </p>
      </div>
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
