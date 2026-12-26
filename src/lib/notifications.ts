/**
 * lib/notifications.ts
 * ---------------------------------------------------------------------------
 * Device-local read tracking for the header bell.
 *
 * The feed itself is server-computed (`GET /api/notifications`); read state
 * lives in `localStorage`: a watermark timestamp ("Mark all read") plus the
 * notices opened one by one since. A notice newer than the watermark that the
 * player has not opened counts as unread, so opening the panel alone no longer
 * clears the badge. Guests and storage failures degrade to "all read" rather
 * than a badge that can never clear.
 */

export const NOTIFICATION_SEEN_KEY = 'wikidecks:notifications-seen';

/** Standard bell cadence away from the trading floor. */
export const NOTIFICATION_POLL_MS = 45_000;

/**
 * Accelerated cadence while watching live auctions: outbid and wishlist
 * alerts must land inside the anti-sniping window, not after it.
 */
export const NOTIFICATION_POLL_FAST_MS = 5_000;

/**
 * True on routes where bids land live. Centralized so the bell and its
 * tests agree on exactly which paths count as "watching auctions".
 */
export function isLiveAuctionRoute(pathname: string | null | undefined): boolean {
  if (typeof pathname !== 'string' || pathname.length === 0) return false;
  return (
    pathname === '/auctions' ||
    pathname.startsWith('/auctions/') ||
    pathname === '/marketplace' ||
    pathname.startsWith('/marketplace/')
  );
}

export interface FeedNotification {
  id: string;
  kind: string;
  title: string;
  detail: string;
  href: string;
  createdAt: string;
}

/** Where the notices opened one by one are kept (next to the watermark). */
export const NOTIFICATION_READ_KEY = 'wikidecks:notifications-read';

/** At most this many opened notices are kept: older ones fall under the watermark anyway. */
export const READ_IDS_CAP = 200;

/**
 * A notice's read key. The time is part of it: a notice that comes back with
 * news (a new turn in the same battle) counts as unread again.
 */
export function readKey(item: Pick<FeedNotification, 'id' | 'createdAt'>): string {
  return `${item.id}@${item.createdAt}`;
}

/** Parse the stored list of opened notices; garbage means none. */
export function parseReadIds(raw: string | null | undefined): Set<string> {
  if (typeof raw !== 'string' || raw.trim() === '') return new Set();
  try {
    const value: unknown = JSON.parse(raw);
    return new Set(Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

/** The list to store after opening one more notice, newest last and capped. */
export function withReadId(ids: ReadonlySet<string>, key: string): string[] {
  const next = [...ids].filter((id) => id !== key);
  next.push(key);
  return next.slice(-READ_IDS_CAP);
}

/** Parse a stored watermark; garbage means "never seen". */
export function parseWatermark(raw: string | null | undefined): number {
  if (typeof raw !== 'string' || raw.trim() === '') return 0;
  const stamp = Date.parse(raw);
  return Number.isFinite(stamp) ? stamp : 0;
}

/** True when the item arrived after the watermark and has not been opened since. */
export function isUnread(
  item: Pick<FeedNotification, 'createdAt'> & Partial<Pick<FeedNotification, 'id'>>,
  watermarkMs: number,
  readIds: ReadonlySet<string> = new Set(),
): boolean {
  const stamp = Date.parse(item.createdAt);
  if (!Number.isFinite(stamp)) return false;
  if (stamp <= watermarkMs) return false;
  return item.id === undefined || !readIds.has(readKey({ id: item.id, createdAt: item.createdAt }));
}

/** Unread count for the bell badge. */
export function countUnread(
  items: readonly (Pick<FeedNotification, 'createdAt'> & Partial<Pick<FeedNotification, 'id'>>)[],
  watermarkMs: number,
  readIds: ReadonlySet<string> = new Set(),
): number {
  return items.filter((item) => isUnread(item, watermarkMs, readIds)).length;
}

/** A short, friendly heading for each kind of notice (the raw kind read like code). */
export const KIND_LABEL: Record<string, string> = {
  outbid: 'Outbid',
  friend_request: 'Friend request',
  friend_accepted: 'New friend',
  trade_offer: 'Trade offer',
  trade_answer: 'Trade',
  duel_challenge: 'Challenge',
  room_invite: 'Battle invite',
  guild_invite: 'Guild invite',
  guild_gift: 'Guild gift',
  pro_gift: 'Gift',
  wishlist: 'Wishlist',
  sale: 'Sold',
  won: 'Auction won',
  unsold: 'Not sold',
  battle_turn: 'Your turn',
  battle_over: 'Battle',
  contest_prize: 'Prize',
  achievement_ready: 'Achievement',
  message: 'Message',
};

export function kindLabel(kind: string): string {
  return KIND_LABEL[kind] ?? kind.replaceAll('_', ' ');
}
