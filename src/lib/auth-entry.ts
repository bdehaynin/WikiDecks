import { suspensionMessage } from './moderation';

/** What NextAuth calls a Google sign-in that failed, or that the player cancelled. */
const GOOGLE_FAILURES = new Set([
  'OAuthSignin',
  'OAuthCallback',
  'OAuthCreateAccount',
  'OAuthAccountNotLinked',
  'Callback',
  'AccessDenied',
  'Configuration',
]);

/** Legacy auth URLs and protected-page redirects enter the same landing-page widget. */
export function authLandingUrl(
  mode: 'login' | 'register',
  callbackUrl?: string | string[],
  error?: string | string[],
) {
  const params = new URLSearchParams({ auth: mode });
  if (typeof callbackUrl === 'string') params.set('callbackUrl', callbackUrl);
  if (typeof error === 'string') {
    if (GOOGLE_FAILURES.has(error)) params.set('error', 'google');
    else if (suspensionMessage(error)) params.set('error', error);
  }
  // On a phone the form is far below the headline: the anchor goes straight to it.
  return `/?${params}#account`;
}

/** Error code the credentials sign-in returns when it refuses to try again yet. */
export const SIGN_IN_THROTTLED = 'TOO_MANY_ATTEMPTS';

/** The sign-in could not be checked (database trouble): not a wrong password. */
export const SIGN_IN_UNAVAILABLE = 'SIGN_IN_UNAVAILABLE';

const INVITE_LINES = {
  guild: 'You are invited to a guild on WikiDecks',
  battle: 'You are invited to a group battle on WikiDecks',
  friend: 'A friend invited you to WikiDecks',
  profile: 'A player shared their profile on WikiDecks',
  lot: 'A player shared an auction on WikiDecks',
};

/** The code of the group battle an address opens, or null. */
export function groupCodeOf(callbackUrl: string): string | null {
  const [path = ''] = callbackUrl.split(/[?#]/);
  return /^\/battle\/group\/(\w+)$/.exec(path)?.[1]?.toUpperCase() ?? null;
}

/**
 * What a link another player sent is for, or null. Also its title where it is pasted in a chat.
 * `from`: that player's name, the guild's or the card's, as `server/inviter.ts` found it.
 */
export function inviteTitle(callbackUrl: string | null, from?: string | null): string | null {
  if (!callbackUrl) return null;
  const [path = '', query = ''] = callbackUrl.split('?');
  const asked = new URLSearchParams(query);
  if (path === '/guilds' && asked.has('invite')) {
    return from ? `You are invited to the guild ${from} on WikiDecks` : INVITE_LINES.guild;
  }
  if (groupCodeOf(callbackUrl)) {
    return from ? `${from} invited you to a group battle on WikiDecks` : INVITE_LINES.battle;
  }
  // Without the mark the link comes from the site's own notices, to a player who has an account.
  if (path === '/auctions' && asked.has('lot') && asked.has('shared')) {
    return from ? `${from} is up for auction on WikiDecks` : INVITE_LINES.lot;
  }
  if (path !== '/profile' || !asked.has('userId')) return null;
  if (!asked.has('invite')) return INVITE_LINES.profile;
  return from ? `${from} invited you to WikiDecks` : INVITE_LINES.friend;
}

/**
 * What to tell someone who arrives from a link another player sent, or null.
 * They are often new, and on a phone they see the form before the headline.
 */
export function inviteLine(callbackUrl: string | null, from?: string | null): string | null {
  const title = inviteTitle(callbackUrl, from);
  const friend = from && friendInviteOf(callbackUrl) ? ` and ${from} as a friend` : '';
  return title && `${title}, the card game made from Wikipedia. Start with 10 packs${friend}.`;
}

/** Whose personal invite link an address is, with its code: a new account made from it is their friend. */
export function friendInviteOf(
  callbackUrl: string | null,
): { userId: string; code: string } | null {
  const [path, query = ''] = (callbackUrl ?? '').split('#')[0]!.split('?');
  const asked = new URLSearchParams(query);
  const userId = asked.get('userId');
  const code = asked.get('invite');
  return path === '/profile' && userId && code ? { userId, code } : null;
}

const PAGE_LINES: Record<string, string> = {
  '/pack': 'open packs',
  '/battle': 'battle',
  '/collection': 'see your collection',
  '/auctions': 'enter the Auction House',
  '/trades': 'trade cards',
  '/friends': 'see your friends',
  '/messages': 'read your messages',
  '/notifications': 'see your notifications',
  '/guilds': 'see the guilds',
  '/rewards': 'see your rewards',
  '/pro': 'see PRO',
  '/settings': 'change your settings',
  '/profile': 'see your profile',
  '/recap': 'see your recap',
};

/** Why a signed-out visitor landed on the form, or null when they came to it themselves. */
export function signInLine(callbackUrl: string | null): string | null {
  if (!callbackUrl || inviteLine(callbackUrl)) return null;
  const [, section = ''] = callbackUrl.split(/[?#]/)[0]!.split('/');
  const line = PAGE_LINES[`/${section}`];
  return line ? `Sign in to ${line}.` : null;
}
