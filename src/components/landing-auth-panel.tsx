'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import { inviteLine } from '@/lib/auth-entry';
import { guestPackUrl } from '@/lib/guest-pack';

import { AuthFormFor, type AuthMode } from './auth-form';

/** On its own: reading the address here keeps only this, and not the form, out of the HTML. */
function FollowAddress({ onChange }: { onChange: (address: string) => void }) {
  const address = useSearchParams()?.toString() ?? '';
  useEffect(() => onChange(address), [address, onChange]);
  return null;
}

/**
 * Switch only the account widget; leave the landing page and carousel mounted.
 * `address`: the query the server drew the form for.
 */
export function LandingAuthPanel({
  address: drawn = '',
  inviter = null,
}: {
  address?: string;
  inviter?: string | null;
}) {
  const [address, setAddress] = useState(drawn);
  const params = useMemo(() => new URLSearchParams(address), [address]);
  const asked: AuthMode = params.get('auth') === 'login' ? 'login' : 'register';
  const [mode, setMode] = useState<AuthMode>(asked);
  // The links under the headline pick the form through the address.
  useEffect(() => setMode(asked), [asked]);

  const callbackUrl = params.get('callbackUrl');
  const invited = mode === 'register' && inviteLine(callbackUrl) !== null;

  function change(next: AuthMode) {
    setMode(next);
    // Keeps a reload or a shared link on the form being shown.
    const url = new URL(window.location.href);
    url.searchParams.set('auth', next);
    window.history.replaceState(window.history.state, '', url);
  }

  return (
    <>
      <Suspense fallback={null}>
        <FollowAddress onChange={setAddress} />
      </Suspense>
      {params.get('deleted') === '1' ? (
        <p
          role="status"
          className="mx-auto mb-4 max-w-md rounded-xl bg-emerald-500/10 px-4 py-3 text-center text-sm font-medium text-emerald-700 ring-1 ring-inset ring-emerald-500/30 dark:text-emerald-300"
        >
          Your account has been deleted.
        </p>
      ) : null}
      <AuthFormFor address={params} mode={mode} onModeChange={change} inviter={inviter} />
      {/* A friend's link is often the first they hear of the game. */}
      {invited ? (
        <p className="mx-auto mt-4 max-w-md text-center text-sm text-ink-secondary">
          Just curious?{' '}
          <Link
            href={guestPackUrl(callbackUrl)}
            className="font-semibold text-ink-accent hover:underline"
          >
            Open a free pack first
          </Link>
          , no account needed.
        </p>
      ) : null}
    </>
  );
}
