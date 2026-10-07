import { Suspense } from 'react';

import { AuthForm } from '@/components/auth-form';

export const metadata = { title: 'Sign in' };

/**
 * `useSearchParams` (inside AuthForm) requires a Suspense boundary during
 * static generation, otherwise Next refuses to prerender the route.
 */
export default function LoginPage() {
  return (
    <Suspense fallback={<div className="panel mx-auto max-w-md animate-pulse p-6" />}>
      <AuthForm mode="login" />
    </Suspense>
  );
}
