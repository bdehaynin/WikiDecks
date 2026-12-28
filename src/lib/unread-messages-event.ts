/**
 * lib/unread-messages-event.ts
 * ---------------------------------------------------------------------------
 * The header bell already reads who has written to the player. It announces
 * that count so the menu can mark Messages without a request of its own. The last
 * count is kept for a menu that opens after it.
 */

export const UNREAD_MESSAGES_EVENT = 'wikidecks:unread-messages';

let last = 0;

export function announceUnreadMessages(senders: number) {
  last = senders;
  window.dispatchEvent(new CustomEvent<number>(UNREAD_MESSAGES_EVENT, { detail: senders }));
}

export function lastUnreadMessages(): number {
  return last;
}
