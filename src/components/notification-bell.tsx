'use client';

/**
 * components/notification-bell.tsx
 * ---------------------------------------------------------------------------
 * Header notification bell with an unread badge and a sliding dropdown.
 *
 * The feed is server-aggregated (`GET /api/notifications`, polled); read
 * state is device-local (`lib/notifications.ts`, `notification-list.tsx`): a
 * notice stays unread until it is opened or "Mark all read" is pressed, so
 * opening the panel no longer clears the badge by itself. Each row deep-links
 * to its view, and "See all" opens the full page. Guests render nothing -
 * there is nobody to notify.
 *
 * Polling is context-aware: the trading floor (`/auctions`, `/marketplace`)
 * polls every 5s so outbid and wishlist alerts land inside the anti-sniping
 * window, everywhere else every 45s. Hidden tabs skip ticks (the cadence
 * resumes on return), and navigating away resets to the standard interval.
 */

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Bell } from 'lucide-react';

import { announceUnreadMessages } from '@/lib/unread-messages-event';
import { createPortal } from 'react-dom';

import {
  countUnread,
  isLiveAuctionRoute,
  AUCTION_ENTERED_EVENT,
  NOTICES_DUE_EVENT,
  NOTIFICATION_POLL_FAST_MS,
  NOTIFICATION_POLL_MS,
} from '@/lib/notifications';
import { errorMessage, getNotifications, type FeedNotification } from '@/lib/api-client';
import { clearSeenNotices, showAppBadge } from '@/lib/pwa';
import { useVisiblePolling } from '@/lib/use-visible-polling';
import {
  NOTICE_OPENED_EVENT,
  NOTICES_READ_EVENT,
  TRADE_NEWS_EVENT,
} from '@/lib/notice-opened-event';
import { PLAYER_AUCTION_SALE_EVENT, PLAYER_BALANCE_REFRESH_EVENT } from './player-provider';

import { NotificationRows, useNotificationReadState } from './notification-list';
import { useToast } from './toast-provider';
import { useBackToClose } from './use-back-to-close';

export function NotificationBell({ layout = 'icon' }: { layout?: 'icon' | 'nav' }) {
  const { data: session, status } = useSession();
  const userId = session?.user?.id ?? '';
  const pathname = usePathname();
  const { notify } = useToast();
  const [items, setItems] = useState<FeedNotification[]>([]);
  const [answered, setAnswered] = useState(false);
  const { seen, readIds, markRead, markAllRead } = useNotificationReadState(userId);
  const [open, setOpen] = useState(false);
  const [panelStyle, setPanelStyle] = useState<CSSProperties>({});
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // The panel sits at the end of the page: without this, Tab goes through the menu first.
  useEffect(() => {
    if (open) panelRef.current?.focus({ preventScroll: true });
  }, [open]);

  // Without a lot of their own or a bid, nothing here can run out in seconds.
  const [atStake, setAtStake] = useState(true);
  const live = isLiveAuctionRoute(pathname) && atStake;

  // `notify` rides a ref so toast-context churn can never recreate the
  // loader and restart the interval: one mount, one timer per cadence.
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const loadingRef = useRef(false);
  // Polls run every few seconds: report a failure once per outage, not on
  // every tick (a flaky connection used to stack identical toasts).
  const failingRef = useRef(false);
  const seenActionIds = useRef<Set<string>>(new Set());
  // The page has just read its own data: what the first answer lists is already
  // in it, so only later news makes the page read it again.
  const firstLoadRef = useRef(true);

  const load = useCallback(async () => {
    if (loadingRef.current || document.hidden || navigator.onLine === false) return;
    loadingRef.current = true;
    const firstLoad = firstLoadRef.current;
    firstLoadRef.current = false;
    try {
      const result = await getNotifications();
      let balanceChanged = false;
      let saleCompleted = false;
      let tradeNews = false;
      for (const item of result.notifications) {
        if (!['outbid', 'sale', 'trade_offer', 'trade_answer'].includes(item.kind)) continue;
        const eventKey = `${item.id}:${item.createdAt}`;
        if (seenActionIds.current.has(eventKey)) continue;
        seenActionIds.current.add(eventKey);
        if (item.kind !== 'trade_offer') balanceChanged = true;
        if (item.kind === 'sale') saleCompleted = true;
        if (item.kind.startsWith('trade')) tradeNews = true;
      }
      // Closed by this very read: what the page shows was read a moment before.
      if (result.closed || (balanceChanged && !firstLoad))
        window.dispatchEvent(new Event(PLAYER_BALANCE_REFRESH_EVENT));
      if (result.closed || (saleCompleted && !firstLoad))
        window.dispatchEvent(new Event(PLAYER_AUCTION_SALE_EVENT));
      if (tradeNews && !firstLoad) window.dispatchEvent(new Event(TRADE_NEWS_EVENT));
      setAtStake(result.atStake !== false);
      setItems(result.notifications);
      setAnswered(true);
      window.dispatchEvent(new CustomEvent(NOTICES_READ_EVENT, { detail: result.notifications }));
      announceUnreadMessages(
        result.unreadConversations ??
          result.notifications.filter((item) => item.kind === 'message').length,
      );
      failingRef.current = false;
      void clearSeenNotices();
    } catch (cause) {
      if (!failingRef.current) {
        failingRef.current = true;
        notifyRef.current(errorMessage(cause, 'Could not load notifications.'));
      }
    } finally {
      loadingRef.current = false;
    }
  }, []);

  useVisiblePolling(
    load,
    live ? NOTIFICATION_POLL_FAST_MS : NOTIFICATION_POLL_MS,
    status === 'authenticated',
  );
  useEffect(() => {
    const due = () => void load();
    const entered = () => setAtStake(true);
    window.addEventListener(NOTICES_DUE_EVENT, due);
    window.addEventListener(AUCTION_ENTERED_EVENT, entered);
    return () => {
      window.removeEventListener(NOTICES_DUE_EVENT, due);
      window.removeEventListener(AUCTION_ENTERED_EVENT, entered);
    };
  }, [load]);

  const unread = countUnread(items, seen, readIds);

  // The installed app's icon carries the same number, and none once signed out.
  useEffect(() => {
    if (status === 'unauthenticated') showAppBadge(0);
    else if (answered) showAppBadge(unread);
  }, [status, answered, unread]);

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect) return;
      // WikiMasters-style anchoring: the sheet hangs from the bell's leading
      // edge and grows to the right, over the page content. It only shifts
      // left when that would run it off the viewport, and on phones it turns
      // into an edge-to-edge card with symmetric margins.
      const margin = 12;
      const gap = 10;
      const maxWidth = 340;
      const maxPanelHeight = 420;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      // Phones get an edge-to-edge card with symmetric margins; wider
      // viewports anchor to the bell and grow rightwards.
      const fullBleed = viewportWidth < 480;
      const width = fullBleed ? viewportWidth - margin * 2 : maxWidth;
      const anchoredLeft = Math.max(margin, Math.min(rect.left, viewportWidth - width - margin));
      const left = fullBleed ? margin : anchoredLeft;

      // Flip above the bell when a short window (landscape phone, netbook)
      // leaves too little room underneath; otherwise cap and scroll.
      const spaceBelow = viewportHeight - rect.bottom - gap - margin;
      const spaceAbove = rect.top - gap - margin;
      const openUp = spaceBelow < Math.min(maxPanelHeight, 220) && spaceAbove > spaceBelow;
      const available = Math.max(0, openUp ? spaceAbove : spaceBelow);
      // Keep the sheet usable even on absurdly short windows; the list scrolls.
      const maxHeight = Math.max(160, Math.min(maxPanelHeight, available));
      const top = openUp
        ? Math.max(margin, rect.top - gap - maxHeight)
        : Math.min(rect.bottom + gap, Math.max(margin, viewportHeight - margin - maxHeight));

      setPanelStyle({ left, top, width, maxHeight });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, layout]);

  useBackToClose(open, () => setOpen(false));

  if (status !== 'authenticated' || !session?.user) return null;

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    void load();
  }

  return (
    <div className="relative">
      {layout === 'nav' ? (
        <button
          ref={buttonRef}
          type="button"
          onClick={toggle}
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
          aria-expanded={open}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-ink-muted transition-colors hover:bg-black/5 hover:text-ink-body dark:hover:bg-white/5"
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
          ref={buttonRef}
          type="button"
          onClick={toggle}
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
          aria-expanded={open}
          className="relative inline-flex h-8 w-8 flex-none items-center justify-center rounded-lg border border-[var(--border2)] bg-[var(--surface)] text-[var(--text2)] transition-colors [box-shadow:var(--shadow-btn)] hover:text-[var(--ink)]"
        >
          <Bell className="h-4 w-4" aria-hidden />
          {unread > 0 ? (
            <span
              aria-hidden
              className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#2563EB] px-1 font-mono text-[10px] font-bold tabular-nums text-white shadow-[0_0_0_2px_var(--panel-solid)]"
            >
              {unread > 9 ? '9+' : unread}
            </span>
          ) : null}
        </button>
      )}

      {open
        ? createPortal(
            <>
              <div className="fixed inset-0 z-40" aria-hidden onClick={() => setOpen(false)} />
              <div
                ref={panelRef}
                tabIndex={-1}
                role="dialog"
                aria-label="Notifications"
                style={panelStyle}
                className="fixed z-50 flex flex-col overflow-hidden rounded-xl border border-[var(--border2)] bg-[var(--panel-solid)] outline-none [box-shadow:var(--shadow-raised-lg)]"
              >
                <div className="flex shrink-0 items-center justify-between border-b border-[var(--border)] px-4 py-2.5">
                  <h2 className="text-sm font-semibold text-ink">Notifications</h2>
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
                {items.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-ink-muted">
                    No new notifications.
                  </p>
                ) : (
                  <NotificationRows
                    items={items}
                    seen={seen}
                    readIds={readIds}
                    onOpen={(item) => {
                      markRead(item);
                      setOpen(false);
                      window.dispatchEvent(new Event(NOTICE_OPENED_EVENT));
                    }}
                  />
                )}
                <Link
                  href="/notifications"
                  onClick={() => setOpen(false)}
                  className="shrink-0 border-t border-[var(--border)] px-4 py-2.5 text-center text-xs font-medium text-blue-700 hover:bg-black/5 dark:text-blue-300 dark:hover:bg-white/5"
                >
                  See all
                </Link>
              </div>
            </>,
            document.body,
          )
        : null}
    </div>
  );
}
