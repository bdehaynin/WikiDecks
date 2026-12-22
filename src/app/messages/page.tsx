import type { Metadata } from 'next';

import { MessagesView } from '@/components/messages-view';

export const metadata: Metadata = {
  title: 'Messages',
  description: 'Private messages with friends on WikiDecks.',
};

/**
 * `?with=<userId>` deep-links from the friends list into one thread.
 * Read server-side (no Suspense needed) and handed to the client view.
 */
export default async function MessagesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const raw = params['with'];
  const initialWith = (Array.isArray(raw) ? raw[0] : raw)?.trim() || null;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Messages</h1>
      </header>

      <MessagesView key={initialWith ?? ''} initialWith={initialWith} />
    </div>
  );
}
