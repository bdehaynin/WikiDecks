import type { Metadata } from 'next';

import { FriendsView } from '@/components/friends-view';

export const metadata: Metadata = {
  title: 'Friends',
  description: 'Friend requests, online status and duel invitations on WikiDecks.',
};

/**
 * Membership state renders in the browser, so this page is a static shell
 * around a client component like the other authenticated screens.
 */
export default function FriendsPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">Friends</h1>
        <p className="mt-1 text-sm text-slate-400">
          Requests, online status, whispers and duel invitations.
        </p>
      </header>

      <FriendsView />
    </div>
  );
}
