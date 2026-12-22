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
