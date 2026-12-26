import type { Metadata } from 'next';

import { NotificationsView } from '@/components/notifications-view';

export const metadata: Metadata = {
  title: 'Notifications',
  description: 'Everything that happened to your cards, battles, trades and friends.',
};

export const dynamic = 'force-dynamic';

/** The full list behind the header bell's "See all". */
export default function NotificationsPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Notifications</h1>
      </header>

      <NotificationsView />
    </div>
  );
}
