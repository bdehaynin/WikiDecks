/** Legacy auth URLs and protected-page redirects enter the same landing-page widget. */
export function authLandingUrl(mode: 'login' | 'register', callbackUrl?: string | string[]) {
  const params = new URLSearchParams({ auth: mode });
  if (typeof callbackUrl === 'string') params.set('callbackUrl', callbackUrl);
  // On a phone the form is far below the headline: the anchor goes straight to it.
  return `/?${params}#account`;
}

/** Error code the credentials sign-in returns when it refuses to try again yet. */
export const SIGN_IN_THROTTLED = 'TOO_MANY_ATTEMPTS';
