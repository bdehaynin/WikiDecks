'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AuthForm, type AuthMode } from './auth-form';

/** Switch only the account widget; leave the landing page and carousel mounted. */
export function LandingAuthPanel() {
  const params = useSearchParams();
  const [mode, setMode] = useState<AuthMode>(() =>
    params.get('auth') === 'login' ? 'login' : 'register',
  );

  return <AuthForm key={mode} mode={mode} onModeChange={setMode} />;
}
