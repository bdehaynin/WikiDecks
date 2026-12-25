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

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  ArrowLeftRight,
  Award,
  Bell,
  Coins,
  Gavel,
  Heart,
  MessageCircle,
  Trophy,
  UserPlus,
  Users,
  Zap,
} from 'lucide-react';

import { announceUnreadMessages } from '@/lib/unread-messages-event';
import { createPortal } from 'react-dom';

import {
  countUnread,
  isLiveAuctionRoute,
  NOTIFICATION_POLL_FAST_MS,
  NOTIFICATION_POLL_MS,
  NOTIFICATION_SEEN_KEY,
  parseWatermark,
} from '@/lib/notifications';
import { errorMessage, getNotifications, type FeedNotification } from '@/lib/api-client';
import { timeAgo } from '@/lib/friends-feed';
import { cn } from '@/lib/cn';
import { useVisiblePolling } from '@/lib/use-visible-polling';
import { NOTICE_OPENED_EVENT, TRADE_NEWS_EVENT } from '@/lib/notice-opened-event';
import { PLAYER_AUCTION_SALE_EVENT, PLAYER_BALANCE_REFRESH_EVENT } from './player-provider';

import { useToast } from './toast-provider';
import { useBackToClose } from './use-back-to-close';

const KIND_ICON = {
  outbid: Gavel,
  friend_request: UserPlus,
  friend_accepted: UserPlus,
  trade_offer: ArrowLeftRight,
  trade_answer: ArrowLeftRight,
  duel_challenge: Zap,
  room_invite: Users,
  guild_invite: Users,
  guild_gift: Heart,
  wishlist: Heart,
  sale: Coins,
  won: Gavel,
  unsold: Gavel,
  battle_turn: Zap,
  battle_over: Zap,
  contest_prize: Trophy,
  achievement_ready: Award,
  message: MessageCircle,
} as const;

/** One mark per player: two people sharing a browser each have their own unread count. */
const seenKey = (userId: string) => `${NOTIFICATION_SEEN_KEY}:${userId}`;

function readWatermark(userId: string): number {
  try {
    return parseWatermark(
      window.localStorage.getItem(seenKey(userId)) ??
        window.localStorage.getItem(NOTIFICATION_SEEN_KEY),
    );
  } catch {
    return 0;
  }
}

function writeWatermarkNow(userId: string): number {
  const now = Date.now();
  try {
    window.localStorage.setItem(seenKey(userId), new Date(now).toISOString());
  } catch {
    // Private mode: the badge simply recomputes next mount.
  }
  return now;
}

export function NotificationBell({ layout = 'icon' }: { layout?: 'icon' | 'nav' }) {
  const { data: session, status } = useSession();
  const userId = session?.user?.id ?? '';
  const pathname = usePathname();
  const { notify } = useToast();
  const [items, setItems] = useState<FeedNotification[]>([]);
  const [seen, setSeen] = useState(0);
  // What was seen before the panel opened: opening it clears the count, but the rows still show
  // which notices are new.
  const [seenBefore, setSeenBefore] = useState(0);
  const [open, setOpen] = useState(false);
  const [panelStyle, setPanelStyle] = useState<CSSProperties>({});
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // The panel sits at the end of the page: without this, Tab goes through the menu first.
  useEffect(() => {
    if (open) panelRef.current?.focus({ preventScroll: true });
  }, [open]);

  const live = isLiveAuctionRoute(pathname);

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
      if (balanceChanged && !firstLoad)
        window.dispatchEvent(new Event(PLAYER_BALANCE_REFRESH_EVENT));
      if (saleCompleted && !firstLoad) window.dispatchEvent(new Event(PLAYER_AUCTION_SALE_EVENT));
      if (tradeNews && !firstLoad) window.dispatchEvent(new Event(TRADE_NEWS_EVENT));
      setItems(result.notifications);
      announceUnreadMessages(
        result.unreadConversations ??
          result.notifications.filter((item) => item.kind === 'message').length,
      );
      failingRef.current = false;
    } catch (cause) {
      if (!failingRef.current) {
        failingRef.current = true;
        notifyRef.current(errorMessage(cause, 'Could not load notifications.'));
      }
    } finally {
      loadingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (status === 'authenticated') setSeen(readWatermark(userId));
  }, [status, userId]);
  useVisiblePolling(
    load,
    live ? NOTIFICATION_POLL_FAST_MS : NOTIFICATION_POLL_MS,
    status === 'authenticated',
  );

  const unread = countUnread(items, seen);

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
    setSeenBefore(seen);
    setSeen(writeWatermarkNow(userId));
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
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-ink-muted transition-colors hover:bg-white/5 hover:text-ink-body"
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
                  <button
                    type="button"
                    onClick={() => {
                      const now = writeWatermarkNow(userId);
                      setSeen(now);
                      setSeenBefore(now);
                    }}
                    className="tap-area relative text-xs font-medium text-blue-700 hover:underline dark:text-blue-300"
                  >
                    Mark all read
                  </button>
                </div>
                {items.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-ink-muted">
                    No new notifications.
                  </p>
                ) : (
                  <ul className="min-h-0 overflow-y-auto">
                    {items.map((item) => {
                      const Icon = KIND_ICON[item.kind] ?? Bell;
                      const fresh = Date.parse(item.createdAt) > seenBefore;
                      return (
                        <li key={item.id}>
                          <Link
                            href={item.href}
                            onClick={() => {
                              setOpen(false);
                              window.dispatchEvent(new Event(NOTICE_OPENED_EVENT));
                            }}
                            className={cn(
                              'flex items-start gap-2.5 border-b border-[var(--border)] px-4 py-2.5 transition-colors hover:bg-black/5 dark:hover:bg-white/5',
                              fresh && 'bg-blue-500/5',
                            )}
                          >
                            <span
                              className={cn(
                                'mt-0.5 rounded-md p-1',
                                fresh
                                  ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                                  : 'bg-surface-sunken text-ink-muted',
                              )}
                            >
                              <Icon className="h-3 w-3" aria-hidden />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-baseline justify-between gap-2 text-[10px] text-ink-muted">
                                <span className="truncate font-semibold uppercase tracking-[0.1em]">
                                  {item.kind.replace('_', ' ')}
                                </span>
                                <span className="shrink-0 text-[11px]">
                                  {timeAgo(item.createdAt)}
                                </span>
                              </span>
                              <span className="mt-0.5 block text-[13px] leading-4 text-ink">
                                {item.title}
                              </span>
                              <span className="mt-0.5 block text-xs leading-4 text-ink-muted">
                                {item.detail}
                              </span>
                            </span>
                            {fresh ? (
                              <span
                                aria-hidden
                                className="ml-auto mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-500"
                              />
                            ) : null}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </>,
            document.body,
          )
        : null}
    </div>
  );
}
