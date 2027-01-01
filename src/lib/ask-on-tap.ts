import {
  auctionsPath,
  BOOSTERS_PATH,
  collectionPath,
  FIRST_BOARD_QUERY,
  FIRST_COLLECTION_QUERY,
  MY_GUILD_PATH,
  MY_PROFILE_PATH,
  THREADS_PATH,
  TRADES_PATH,
} from './api-client';
import { groupPath, type GroupedRead } from './grouped-requests';
import { isRecapSeason } from './recap-season';
import { BATTLES_PATH } from './wiki-battle-client';

/**
 * lib/ask-on-tap.ts
 * ---------------------------------------------------------------------------
 * A page opened by a link asks for its content once its code is there, a moment
 * after the tap. Here the question leaves with the tap, and the page's own first
 * request takes that answer (`window.__askEarly` in `early-session.ts`): the
 * same number of requests, sooner. The page opened by its address has the same
 * head start from its own script (`askEarlyScript`).
 */

interface FirstAsk {
  url?: string;
  /** Small reads the page makes together. */
  reads?: readonly GroupedRead[];
}

/** What each page asks first, exactly as it asks for it: another address would ask twice. */
function firstAsk(href: string): FirstAsk | null {
  switch (href) {
    case '/pack': {
      const recap = isRecapSeason(new Date()) ? (['recap'] as const) : [];
      return { url: BOOSTERS_PATH, reads: ['daily', 'themes', ...recap] };
    }
    case '/battle':
      return { url: BATTLES_PATH };
    case '/collection':
      return { url: collectionPath(FIRST_COLLECTION_QUERY) };
    case '/trades':
      return { url: TRADES_PATH };
    case '/auctions':
      return { url: auctionsPath(FIRST_BOARD_QUERY), reads: ['listings', 'bids'] };
    case '/guilds':
      return { url: MY_GUILD_PATH };
    case '/messages':
      return { url: THREADS_PATH };
    case '/profile':
      return { url: MY_PROFILE_PATH };
    case '/friends':
      return { reads: ['friends', 'feed'] };
    case '/rewards':
      return { reads: ['achievements', 'quests'] };
    default:
      return null;
  }
}

declare global {
  interface Window {
    /** Asks now, and hands the answer to the first request for that address. */
    __askEarly?: (url: string) => void;
  }
}

let signedIn = false;

/** These pages ask nothing for a visitor. */
export function askOnTapFor(player: boolean): void {
  signedIn = player;
}

/** Call from a link's `onNavigate`, which leaves out new tabs and links outside the site. */
export function askOnTap(href: string): void {
  if (!signedIn || !window.__askEarly || window.location.pathname === href) return;
  const first = firstAsk(href);
  if (first?.url) window.__askEarly(first.url);
  if (first?.reads) {
    window.__askEarly(groupPath(first.reads));
    window.__earlyGroup = [[...first.reads], Date.now()];
  }
}
