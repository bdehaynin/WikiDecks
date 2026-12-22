import { expect, it } from 'vitest';
import { authLandingUrl } from './auth-entry';

it('keeps sign-in entry points on the landing page while preserving the intended destination', () => {
  expect(authLandingUrl('login')).toBe('/?auth=login#account');
  expect(authLandingUrl('login', undefined, 'OAuthCallback')).toContain('error=google');
  expect(authLandingUrl('login', undefined, 'SessionRequired')).toBe('/?auth=login#account');
  expect(authLandingUrl('register')).toBe('/?auth=register#account');
  const url = new URL(authLandingUrl('login', '/trades?tab=incoming'), 'https://wiki-decks.com');
  expect(url.pathname).toBe('/');
  expect(url.searchParams.get('callbackUrl')).toBe('/trades?tab=incoming');
});
