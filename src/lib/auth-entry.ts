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
  if (typeof error === 'string' && GOOGLE_FAILURES.has(error)) params.set('error', 'google');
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
  profile: 'A player shared their profile on WikiDecks',
};

/**
 * What to tell someone who arrives from a link another player sent, or null.
 * They are often new, and on a phone they see the form before the headline.
 */
export function inviteLine(callbackUrl: string | null): string | null {
  if (!callbackUrl) return null;
  const [path = '', query = ''] = callbackUrl.split('?');
  const asked = new URLSearchParams(query);
  const kind =
    path === '/guilds' && asked.has('invite')
      ? 'guild'
      : /^\/battle\/group\/\w+$/.test(path)
        ? 'battle'
        : path === '/profile' && asked.has('userId')
          ? 'profile'
          : null;
  return kind && `${INVITE_LINES[kind]}, the card game made from Wikipedia. Start with 10 packs.`;
}
