/**
 * lib/unread-messages-event.ts
 * ---------------------------------------------------------------------------
 * The header bell already reads who has written to the player. It announces
 * that count so the menu can mark Messages without a request of its own.
 */

export const UNREAD_MESSAGES_EVENT = 'wikidecks:unread-messages';

export function announceUnreadMessages(senders: number) {
  window.dispatchEvent(new CustomEvent<number>(UNREAD_MESSAGES_EVENT, { detail: senders }));
}
