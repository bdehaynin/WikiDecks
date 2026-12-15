import type { Metadata } from 'next';
import { Suspense } from 'react';

import { ResetPasswordForm } from '@/components/account/account-link-form';

export const metadata: Metadata = {
  title: 'Reset password',
  robots: { index: false },
  // The token rides in the query string: never send it to other sites.
  referrer: 'no-referrer',
};

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPasswordForm />
    </Suspense>
  );
}
