'use client';

/**
 * components/notification-list.tsx
 * ---------------------------------------------------------------------------
 * The rows of the notification feed, shared by the header bell's panel and
 * the full `/notifications` page, plus the device-local read state both use.
 *
 * A notice stays unread until the player opens it or presses "Mark all read":
 * opening the panel only shows them. Both views listen for the same change
 * event, so reading a notice on the page also updates the bell's badge.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Award,
  Bell,
  Coins,
  Gavel,
  Gift,
  Heart,
  MessageCircle,
  Minus,
  PartyPopper,
  Swords,
  Trophy,
  UserPlus,
  Users,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';

import type { FeedNotification } from '@/lib/api-client';
import { EarlyLink } from './early-link';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/friends-feed';
import {
  isUnread,
  kindLabel,
  NOTIFICATION_READ_KEY,
  NOTIFICATION_SEEN_KEY,
  parseReadIds,
  parseWatermark,
  readKey,
  withReadId,
} from '@/lib/notifications';
import { serverNow } from '@/lib/server-clock';

const KIND_ICON: Record<string, LucideIcon> = {
  outbid: Gavel,
  friend_request: UserPlus,
  friend_accepted: UserPlus,
  bravo: PartyPopper,
  trade_offer: ArrowLeftRight,
  trade_answer: ArrowLeftRight,
  duel_challenge: Swords,

  guild_invite: Users,
  guild_gift: Heart,
  guild_ask: Users,
  pro_gift: Gift,
  wishlist: Heart,
  sale: Coins,
  won: Gavel,
  unsold: Gavel,
  battle_turn: Zap,
  battle_over: Swords,
  achievement_ready: Award,
  message: MessageCircle,
};

/** A finished battle shows its result: a trophy, a cross or a level line. */
const OUTCOME_ICON: Record<NonNullable<FeedNotification['outcome']>, LucideIcon> = {
  won: Trophy,
  lost: X,
  draw: Minus,
};

export function notificationIcon(item: Pick<FeedNotification, 'kind' | 'outcome'>): LucideIcon {
  if (item.outcome) return OUTCOME_ICON[item.outcome];
  return KIND_ICON[item.kind] ?? Bell;
}

/** Heading over the row: a battle's result in words, otherwise the kind of notice. */
export function notificationLabel(item: Pick<FeedNotification, 'kind' | 'outcome'>): string {
  if (item.outcome === 'won') return 'Victory';
  if (item.outcome === 'lost') return 'Defeat';
  if (item.outcome === 'draw') return 'Draw';
  return kindLabel(item.kind);
}

const READ_CHANGE_EVENT = 'wikidecks:notifications-read-change';

/** One mark per player: two people sharing a browser each have their own unread count. */
const seenKey = (userId: string) => `${NOTIFICATION_SEEN_KEY}:${userId}`;
const readIdsKey = (userId: string) => `${NOTIFICATION_READ_KEY}:${userId}`;

function load(userId: string): { seen: number; readIds: Set<string> } {
  try {
    return {
      seen: parseWatermark(
        window.localStorage.getItem(seenKey(userId)) ??
          window.localStorage.getItem(NOTIFICATION_SEEN_KEY),
      ),
      readIds: parseReadIds(window.localStorage.getItem(readIdsKey(userId))),
    };
  } catch {
    return { seen: 0, readIds: new Set() };
  }
}

/** The player's read state on this device, kept in step across the bell and the page. */
export function useNotificationReadState(userId: string) {
  const [state, setState] = useState<{ seen: number; readIds: Set<string> }>({
    seen: 0,
    readIds: new Set(),
  });

  useEffect(() => {
    if (!userId) return;
    const sync = () => setState(load(userId));
    sync();
    window.addEventListener(READ_CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(READ_CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [userId]);

  const markRead = useCallback(
    (item: Pick<FeedNotification, 'id' | 'createdAt'>) => {
      if (!userId) return;
      const current = load(userId);
      try {
        window.localStorage.setItem(
          readIdsKey(userId),
          JSON.stringify(withReadId(current.readIds, readKey(item))),
        );
      } catch {
        // Private mode: the row simply stays marked until the page reloads.
      }
      window.dispatchEvent(new Event(READ_CHANGE_EVENT));
    },
    [userId],
  );

  const markAllRead = useCallback(() => {
    if (!userId) return;
    try {
      // The server's time: notices carry it, and a slow device would leave the newest unread.
      window.localStorage.setItem(seenKey(userId), new Date(serverNow()).toISOString());
      window.localStorage.removeItem(readIdsKey(userId));
    } catch {
      // Private mode: nothing to keep.
    }
    window.dispatchEvent(new Event(READ_CHANGE_EVENT));
  }, [userId]);

  return { ...state, markRead, markAllRead };
}

export function NotificationRows({
  items,
  seen,
  readIds,
  onOpen,
  roomy = false,
}: {
  items: readonly FeedNotification[];
  seen: number;
  readIds: ReadonlySet<string>;
  onOpen: (item: FeedNotification) => void;
  /** The full page: larger icons and text. */
  roomy?: boolean;
}) {
  return (
    <ul className="min-h-0 overflow-y-auto">
      {items.map((item) => {
        const Icon = notificationIcon(item);
        const fresh = isUnread(item, seen, readIds);
        return (
          <li key={item.id}>
            <EarlyLink
              href={item.href}
              onClick={() => onOpen(item)}
              className={cn(
                'flex items-start gap-2.5 border-b border-[var(--border)] transition-colors hover:bg-black/5 dark:hover:bg-white/5',
                roomy ? 'gap-3 px-4 py-3.5 sm:px-5' : 'px-4 py-2.5',
                fresh && 'bg-blue-500/5',
              )}
            >
              <span
                className={cn(
                  'mt-0.5 rounded-md',
                  roomy ? 'p-1.5' : 'p-1',
                  item.outcome === 'won'
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : item.outcome === 'lost'
                      ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      : fresh
                        ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                        : 'bg-surface-sunken text-ink-muted',
                )}
              >
                <Icon className={roomy ? 'h-4 w-4' : 'h-3 w-3'} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2 text-[10px] text-ink-muted">
                  <span className="truncate font-semibold uppercase tracking-[0.1em]">
                    {notificationLabel(item)}
                  </span>
                  <span className="shrink-0 text-[11px]">{timeAgo(item.createdAt)}</span>
                </span>
                <span
                  className={cn(
                    'mt-0.5 block text-ink',
                    roomy ? 'text-sm leading-5' : 'text-[13px] leading-4',
                  )}
                >
                  {item.title}
                </span>
                <span
                  className={cn(
                    'mt-0.5 block text-ink-muted',
                    roomy ? 'text-[13px] leading-5' : 'text-xs leading-4',
                  )}
                >
                  {item.detail}
                </span>
              </span>
              {fresh ? (
                <span
                  aria-hidden
                  className="ml-auto mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-500"
                />
              ) : null}
              {fresh ? <span className="sr-only">Unread</span> : null}
            </EarlyLink>
          </li>
        );
      })}
    </ul>
  );
}
