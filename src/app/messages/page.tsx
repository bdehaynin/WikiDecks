import { Suspense } from 'react';
import type { Metadata } from 'next';

import { MessagesFromAddress } from '@/components/messages-view';
import { MessagesOutline } from '@/components/messages-outline';

export const metadata: Metadata = {
  title: 'Messages',
  description: 'Private messages with friends on WikiDecks.',
};

/**
 * `?with=<userId>` deep-links from the friends list into one thread.
 * Read in the browser, so the page is built once.
 */
export default function MessagesPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Messages</h1>
      </header>
      <Suspense fallback={<MessagesOutline />}>
        <MessagesFromAddress />
      </Suspense>
    </div>
  );
}
