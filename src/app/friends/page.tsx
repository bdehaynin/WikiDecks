import type { Metadata } from 'next';

import { FriendsFeed } from '@/components/friends-feed';
import { FriendsView } from '@/components/friends-view';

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
    <FriendsView>
      <FriendsFeed />
    </FriendsView>
  );
}
