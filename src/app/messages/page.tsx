import { Suspense } from 'react';
import type { Metadata } from 'next';

import { MessagesFromAddress } from '@/components/messages-view';
import { MessagesOutline } from '@/components/messages-outline';
import { THREADS_PATH } from '@/lib/api-client';
import { askWithFrameScript } from '@/lib/early-session';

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
      {/* The conversations are on the way while the page's code still loads. */}
      <script dangerouslySetInnerHTML={{ __html: askWithFrameScript(THREADS_PATH) }} />
      <Suspense fallback={<MessagesOutline />}>
        <MessagesFromAddress />
      </Suspense>
    </div>
  );
}
