'use client';

/**
 * components/notifications-view.tsx
 * ---------------------------------------------------------------------------
 * The full notification list (`/notifications`, the bell's "See all"): the
 * same feed and read state as the bell, with room for every row.
 */

import { useCallback, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Bell, Loader2 } from 'lucide-react';

import { errorMessage, getNotifications, type FeedNotification } from '@/lib/api-client';
import { countUnread } from '@/lib/notifications';
import { NOTICE_OPENED_EVENT, NOTICES_READ_EVENT } from '@/lib/notice-opened-event';

import { NotificationRows, useNotificationReadState } from './notification-list';

export function NotificationsView() {
  const { data: session } = useSession();
  const userId = session?.user?.id ?? '';
  const { seen, readIds, markRead, markAllRead } = useNotificationReadState(userId);
  const [items, setItems] = useState<FeedNotification[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await getNotifications();
      setItems(result.notifications);
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not load notifications.'));
    }
  }, []);

  useEffect(() => {
    void load();
    // The bell keeps asking: without this it counted notices the page did not list.
    const follow = (event: Event) => {
      setItems((event as CustomEvent<FeedNotification[]>).detail);
      setError(null);
    };
    window.addEventListener(NOTICES_READ_EVENT, follow);
    return () => window.removeEventListener(NOTICES_READ_EVENT, follow);
  }, [load]);

  if (error && !items) {
    return (
      <div className="panel space-y-3 p-6 text-center">
        <p className="text-sm text-ink-body">{error}</p>
        <button type="button" onClick={() => void load()} className="btn-ghost">
          Try again
        </button>
      </div>
    );
  }

  if (!items) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-sm text-ink-muted">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        Loading notifications
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="panel flex flex-col items-center gap-3 px-6 py-12 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-300">
          <Bell className="h-5 w-5" aria-hidden />
        </span>
        <p className="text-sm font-medium text-ink">All quiet for now</p>
        <p className="max-w-xs text-xs text-ink-muted">
          Bids, battles, trades and friend requests will show up here.
        </p>
      </div>
    );
  }

  const unread = countUnread(items, seen, readIds);
  return (
    <section className="panel overflow-hidden p-0">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3 sm:px-5">
        <p className="text-sm text-ink-muted">
          {unread > 0 ? `${unread} unread` : 'You are all caught up'}
        </p>
        {unread > 0 ? (
          <button
            type="button"
            onClick={markAllRead}
            className="tap-area relative text-xs font-medium text-blue-700 hover:underline dark:text-blue-300"
          >
            Mark all read
          </button>
        ) : null}
      </div>
      <NotificationRows
        roomy
        items={items}
        seen={seen}
        readIds={readIds}
        onOpen={(item) => {
          markRead(item);
          window.dispatchEvent(new Event(NOTICE_OPENED_EVENT));
        }}
      />
    </section>
  );
}
