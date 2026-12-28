import type { ReactNode } from 'react';

import { FriendsTabs } from '@/components/friends-tabs';

export default function FriendsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Friends</h1>
      </header>
      <FriendsTabs />
      {children}
    </div>
  );
}
