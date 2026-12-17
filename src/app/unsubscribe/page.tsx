import type { Metadata } from 'next';
import { Suspense } from 'react';

import { UnsubscribePanel } from '@/components/unsubscribe-panel';

export const metadata: Metadata = {
  title: 'Email settings',
  robots: { index: false },
  referrer: 'no-referrer',
};

export default function UnsubscribePage() {
  return (
    <Suspense>
      <UnsubscribePanel />
    </Suspense>
  );
}
