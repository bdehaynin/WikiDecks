'use client';

/**
 * components/notification-bell.tsx
 * ---------------------------------------------------------------------------
 * Header notification bell with an unread badge and a sliding dropdown.
 *
 * The feed is server-aggregated (`GET /api/notifications`, polled); read
 * state is a device-local watermark (`lib/notifications.ts`), so opening
 * the panel marks everything seen without a write. Each row deep-links to
 * its view. Guests render nothing - there is nobody to notify.
 *
 * Polling is context-aware: the trading floor (`/auctions`, `/marketplace`)
 * polls every 5s so outbid and wishlist alerts land inside the anti-sniping
 * window, everywhere else every 45s. Hidden tabs skip ticks (the cadence
 * resumes on return), and navigating away resets to the standard interval.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Bell, Gavel, Heart, Swords, UserPlus, Users, Zap } from 'lucide-react';

import {
  countUnread,
  isLiveAuctionRoute,
  NOTIFICATION_POLL_FAST_MS,
  NOTIFICATION_POLL_MS,
  NOTIFICATION_SEEN_KEY,
  parseWatermark,
} from '@/lib/notifications';
import { errorMessage, getNotifications, type FeedNotification } from '@/lib/api-client';
import { cn } from '@/lib/cn';

import { useToast } from './toast-provider';

const KIND_ICON = {
  outbid: Gavel,
  friend_request: UserPlus,
  trade_offer: Swords,
  duel_challenge: Zap,
  room_invite: Users,
  wishlist: Heart,
} as const;

function readWatermark(): number {
  try {
    return parseWatermark(window.localStorage.getItem(NOTIFICATION_SEEN_KEY));
  } catch {
    return 0;
  }
}

function writeWatermarkNow(): number {
  const now = Date.now();
  try {
    window.localStorage.setItem(NOTIFICATION_SEEN_KEY, new Date(now).toISOString());
  } catch {
    // Private mode: the badge simply recomputes next mount.
  }
  return now;
}

export function NotificationBell({ layout = 'icon' }: { layout?: 'icon' | 'nav' }) {
  const { data: session, status } = useSession();
  const pathname = usePathname();
  const { notify } = useToast();
  const [items, setItems] = useState<FeedNotification[]>([]);
  const [seen, setSeen] = useState(0);
  const [open, setOpen] = useState(false);

  const live = isLiveAuctionRoute(pathname);

  // `notify` rides a ref so toast-context churn can never recreate the
  // loader and restart the interval: one mount, one timer per cadence.
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const loadingRef = useRef(false);

  const load = useCallback(async () => {
    if (loadingRef.current || document.hidden || navigator.onLine === false) return;
    loadingRef.current = true;
    try {
      const result = await getNotifications();
      setItems(result.notifications);
    } catch (cause) {
      notifyRef.current(errorMessage(cause, 'Could not load notifications.'));
    } finally {
      loadingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (status !== 'authenticated') return;
    setSeen(readWatermark());
    void load();
    // A background tab skips ticks (no wasted fetches); returning to it
    // resumes on the same cadence. Route changes rebuild the timer, so
    // leaving the floor restores the standard interval immediately.
    const timer = setInterval(
      () => {
        if (typeof document !== 'undefined' && document.hidden) return;
        void load();
      },
      live ? NOTIFICATION_POLL_FAST_MS : NOTIFICATION_POLL_MS,
    );
    const resume = () => void load();
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [status, load, live]);

  if (status !== 'authenticated' || !session?.user) return null;

  const unread = countUnread(items, seen);

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    setSeen(writeWatermarkNow());
    void load();
  }

  return (
    <div className="relative">
      {layout === 'nav' ? (
        <button
          type="button"
          onClick={toggle}
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
          aria-expanded={open}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-slate-400 transition-colors hover:bg-white/5 hover:text-slate-100"
        >
          <Bell className="h-[18px] w-[18px] shrink-0" aria-hidden />
          Notifications
          {unread > 0 ? (
            <span
              aria-hidden
              className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 font-mono text-[11px] font-bold tabular-nums text-white"
            >
              {unread > 9 ? '9+' : unread}
            </span>
          ) : null}
        </button>
      ) : (
        <button
          type="button"
          onClick={toggle}
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
          aria-expanded={open}
          className="relative rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <Bell className="h-5 w-5" aria-hidden />
          {unread > 0 ? (
            <span
              aria-hidden
              className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[10px] font-bold tabular-nums text-white"
            >
              {unread > 9 ? '9+' : unread}
            </span>
          ) : null}
        </button>
      )}

      {open ? (
        <>
          <div className="fixed inset-0 z-40" aria-hidden onClick={() => setOpen(false)} />
          <div
            role="dialog"
            aria-label="Notifications"
            className={cn(
              'z-50 max-h-96 overflow-y-auto rounded-xl border border-surface-border bg-zinc-950 p-2 shadow-card',
              layout === 'nav' ? 'absolute inset-x-0 top-full mt-2' : 'absolute right-0 mt-2 w-80',
            )}
          >
            {items.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-slate-500">
                All caught up - bids, requests and offers land here.
              </p>
            ) : (
              <ul className="space-y-1">
                {items.map((item) => {
                  const Icon = KIND_ICON[item.kind] ?? Bell;
                  const fresh = seen === 0 || Date.parse(item.createdAt) > seen;
                  return (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        onClick={() => setOpen(false)}
                        className={cn(
                          'flex items-start gap-2.5 rounded-lg px-3 py-2.5 transition-colors hover:bg-white/5',
                          fresh && 'bg-white/[0.03]',
                        )}
                      >
                        <span
                          className={cn(
                            'mt-0.5 rounded-lg p-1.5',
                            fresh
                              ? 'bg-blue-500/15 text-blue-300'
                              : 'bg-surface-sunken text-slate-500',
                          )}
                        >
                          <Icon className="h-3.5 w-3.5" aria-hidden />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-slate-100">
                            {item.title}
                          </span>
                          <span className="block truncate text-xs text-slate-500">
                            {item.detail}
                          </span>
                        </span>
                        {fresh ? (
                          <span
                            aria-hidden
                            className="ml-auto mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blue-400"
                          />
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
