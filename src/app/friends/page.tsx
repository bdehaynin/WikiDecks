import type { Metadata } from 'next';

import { FriendsFeed } from '@/components/friends-feed';
import { FriendsView } from '@/components/friends-view';
import { askGroupEarlyScript } from '@/lib/early-session';
import { FRAME_READS } from '@/lib/grouped-requests';

export const metadata: Metadata = {
  title: 'Friends',
  description: 'Friend requests, online status and battle invitations on WikiDecks.',
};

/**
 * Membership state renders in the browser, so this page is a static shell
 * around a client component like the other authenticated screens.
 */
export default function FriendsPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Friends</h1>
      </header>
      {/* The friends and their news are on the way while the page's code still loads. */}
      <script
        dangerouslySetInnerHTML={{
          __html: askGroupEarlyScript([...FRAME_READS, 'friends', 'feed']),
        }}
      />
      <FriendsView>
        <FriendsFeed />
      </FriendsView>
    </div>
  );
}
