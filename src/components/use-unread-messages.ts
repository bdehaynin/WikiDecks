'use client';

import { useSyncExternalStore } from 'react';

import { lastUnreadMessages, UNREAD_MESSAGES_EVENT } from '@/lib/unread-messages-event';

function subscribe(onChange: () => void) {
  window.addEventListener(UNREAD_MESSAGES_EVENT, onChange);
  return () => window.removeEventListener(UNREAD_MESSAGES_EVENT, onChange);
}

/** How many players wrote something the player has not read, as the bell saw it. */
export function useUnreadMessages(): number {
  return useSyncExternalStore(subscribe, lastUnreadMessages, () => 0);
}
