/**
 * lib/friends-feed.ts
 *
 * The friends feed: what your friends did this week worth a "Bravo" (a big
 * pull, a battle won, an achievement). Pure helpers shared by the server and
 * the page.
 */

import { serverNow } from '@/lib/server-clock';

export const FEED_WINDOW_MS = 7 * 86_400_000;
export const FEED_LIMIT = 30;

/** Only pulls this rare make the feed; anything rarer than a Super Rare. */
export const FEED_PULL_RARITIES = ['ULTRA_RARE', 'LEGENDARY'] as const;

export type FeedKind = 'pull' | 'win' | 'achievement';

export function feedEventKey(kind: FeedKind, id: string): string {
  return `${kind}:${id}`;
}

export function parseFeedEventKey(key: unknown): { kind: FeedKind; id: string } | null {
  if (typeof key !== 'string' || key.length > 120) return null;
  const match = /^(pull|win|achievement):([A-Za-z0-9_-]+)$/.exec(key);
  return match ? { kind: match[1] as FeedKind, id: match[2]! } : null;
}

/**
 * What a battle row on the players board says about the battle. A group
 * battle row only means a win for the player who topped the table.
 */
export function battleLabel(
  sourceKey: string,
  points: number,
  victoryPoints: number,
  /** Who lost the 1v1 battle: a name, or "you". */
  rival?: string,
) {
  if (sourceKey.startsWith('group:')) return points >= victoryPoints ? 'won a group battle' : null;
  if (sourceKey.startsWith('wikibattle:'))
    return rival ? `beat ${rival} in a battle` : 'won a 1v1 battle';
  if (sourceKey.startsWith('tactical:')) return 'won a duel';
  return 'won a battle';
}

/**
 * Battles won in a row by one player as a single line ("beat Mira in a battle
 * 3 times"), so a good evening does not push everyone else off the list. The
 * newest win stands for the others; their bravos are added up.
 */
export function foldWins<
  T extends { kind: FeedKind; userId: string; verb: string; cheers: number; cheered: boolean },
>(items: readonly T[]): Array<T & { times: number }> {
  const folded: Array<T & { times: number }> = [];
  for (const item of items) {
    const last = folded[folded.length - 1];
    if (
      last &&
      item.kind === 'win' &&
      last.kind === 'win' &&
      last.userId === item.userId &&
      last.verb === item.verb
    ) {
      last.times += 1;
      last.cheers += item.cheers;
    } else {
      folded.push({ ...item, times: 1 });
    }
  }
  return folded;
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function timeAgo(at: string | Date, now = serverNow()): string {
  const seconds = Math.max(0, Math.round((now - new Date(at).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}
