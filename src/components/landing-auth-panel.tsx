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

  return <AuthForm key={mode} mode={mode} onModeChange={setMode} />;
}
