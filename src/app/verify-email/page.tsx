import type { Metadata } from 'next';
import { Suspense } from 'react';

import { VerifyEmailPanel } from '@/components/account/account-link-form';

export const metadata: Metadata = {
  title: 'Confirm email',
  robots: { index: false },
  referrer: 'no-referrer',
};

export default function VerifyEmailPage() {
  return (
    <Suspense>
      <VerifyEmailPanel />
    </Suspense>
  );
}
