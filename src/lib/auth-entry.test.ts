import { expect, it } from 'vitest';
import { authLandingUrl, inviteLine } from './auth-entry';

it('keeps sign-in entry points on the landing page while preserving the intended destination', () => {
  expect(authLandingUrl('login')).toBe('/?auth=login#account');
  expect(authLandingUrl('login', undefined, 'OAuthCallback')).toContain('error=google');
  expect(authLandingUrl('login', undefined, 'SessionRequired')).toBe('/?auth=login#account');
  expect(authLandingUrl('register')).toBe('/?auth=register#account');
  const url = new URL(authLandingUrl('login', '/trades?tab=incoming'), 'https://wiki-decks.com');
  expect(url.pathname).toBe('/');
  expect(url.searchParams.get('callbackUrl')).toBe('/trades?tab=incoming');
});

it('recognises the links players send to friends', () => {
  expect(inviteLine('/guilds?invite=abc')).toContain('invited to a guild');
  expect(inviteLine('/battle/group/P7APGC')).toContain('invited to a group battle');
  expect(inviteLine('/profile?userId=abc')).toContain('shared their profile');
  for (const path of [null, '/', '/guilds', '/battle', '/battle/abc', '/profile', '/trades?a=b']) {
    expect(inviteLine(path)).toBeNull();
  }
});
