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

  return <AuthForm mode={mode} onModeChange={change} />;
}
