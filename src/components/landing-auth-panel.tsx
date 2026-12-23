'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AuthForm, type AuthMode } from './auth-form';

/** Switch only the account widget; leave the landing page and carousel mounted. */
export function LandingAuthPanel() {
  const params = useSearchParams();
  const asked: AuthMode = params.get('auth') === 'login' ? 'login' : 'register';
  const [mode, setMode] = useState<AuthMode>(asked);
  // The links under the headline pick the form through the address.
  useEffect(() => setMode(asked), [asked]);

  function change(next: AuthMode) {
    setMode(next);
    // Keeps a reload or a shared link on the form being shown.
    const url = new URL(window.location.href);
    url.searchParams.set('auth', next);
    window.history.replaceState(window.history.state, '', url);
  }

  return (
    <>
      {params.get('deleted') === '1' ? (
        <p
          role="status"
          className="mx-auto mb-4 max-w-md rounded-xl bg-emerald-500/10 px-4 py-3 text-center text-sm font-medium text-emerald-700 ring-1 ring-inset ring-emerald-500/30 dark:text-emerald-300"
        >
          Your account has been deleted.
        </p>
      ) : null}
      <AuthForm mode={mode} onModeChange={change} />
    </>
  );
}
