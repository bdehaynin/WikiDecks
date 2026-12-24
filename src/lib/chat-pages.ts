/**
 * lib/chat-pages.ts
 * ---------------------------------------------------------------------------
 * An open chat reads its latest page again and again, and older pages on request. These put a page
 * together with the messages already on screen.
 */

interface ChatMessage {
  id: string;
  createdAt: string;
}

/** Messages by id, oldest first: a poll and a page of history can overlap. */
export function mergeChat<T extends ChatMessage>(earlier: readonly T[], later: readonly T[]): T[] {
  return [...new Map([...earlier, ...later].map((message) => [message.id, message])).values()].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt),
  );
}

/**
 * True when messages were sent between the last page read and this one: the player was away while
 * more than a page arrived. Merging would leave a hole that "Load earlier" never fills. Compare pages,
 * not what is on screen: a reply just sent is on screen, and hides the hole before it.
 */
export function pageLeavesGap<T extends ChatMessage>(
  previous: readonly T[],
  latest: readonly T[],
  pageSize: number,
): boolean {
  if (latest.length < pageSize) return false;
  const known = new Set(previous.map((message) => message.id));
  return !latest.some((message) => known.has(message.id));
}
