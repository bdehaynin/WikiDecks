/**
 * lib/chat-pace.ts
 * ---------------------------------------------------------------------------
 * How often an open chat asks for new messages. Every read is paid for, and
 * most open chats are silent: only while people are writing does a message
 * have to show within a few seconds.
 */

const TALKING_MS = 3 * 60_000;
const JUST_TALKED_MS = 15 * 60_000;

/** `busyMs`: the pace while people talk. */
export function chatReadMs(busyMs: number, lastMessageAt: string | undefined, now: number): number {
  const quiet = lastMessageAt ? now - Date.parse(lastMessageAt) : Infinity;
  if (quiet < TALKING_MS) return busyMs;
  return quiet < JUST_TALKED_MS ? 10_000 : 15_000;
}
