/**
 * lib/notifications.ts
 * ---------------------------------------------------------------------------
 * Device-local read tracking for the header bell.
 *
 * The feed itself is server-computed (`GET /api/notifications`); read state
 * is a single watermark timestamp in `localStorage`. Anything newer than the
 * watermark counts as unread. Guests and storage failures degrade to "all
 * read" rather than a badge that can never clear.
 */

export const NOTIFICATION_SEEN_KEY = 'wikidecks:notifications-seen';

export interface FeedNotification {
  id: string;
  kind: string;
  title: string;
  detail: string;
  href: string;
  createdAt: string;
}

/** Parse a stored watermark; garbage means "never seen". */
export function parseWatermark(raw: string | null | undefined): number {
  if (typeof raw !== 'string' || raw.trim() === '') return 0;
  const stamp = Date.parse(raw);
  return Number.isFinite(stamp) ? stamp : 0;
}

/** True when the item arrived after the watermark. */
export function isUnread(item: Pick<FeedNotification, 'createdAt'>, watermarkMs: number): boolean {
  const stamp = Date.parse(item.createdAt);
  if (!Number.isFinite(stamp)) return false;
  return stamp > watermarkMs;
}

/** Unread count for the bell badge. */
export function countUnread(
  items: readonly Pick<FeedNotification, 'createdAt'>[],
  watermarkMs: number,
): number {
  return items.filter((item) => isUnread(item, watermarkMs)).length;
}
