import { expect, it } from 'vitest';
import { authLandingUrl, inviteLine, signInLine } from './auth-entry';

it('keeps sign-in entry points on the landing page while preserving the intended destination', () => {
  expect(authLandingUrl('login')).toBe('/?auth=login#account');
  expect(authLandingUrl('login', undefined, 'OAuthCallback')).toContain('error=google');
  expect(authLandingUrl('login', undefined, 'SessionRequired')).toBe('/?auth=login#account');
  expect(authLandingUrl('login', undefined, 'SUSPENDED.insults.0')).toContain(
    'error=SUSPENDED.insults.0',
  );
  expect(authLandingUrl('login', undefined, 'SUSPENDED.<b>.0')).not.toContain('SUSPENDED');
  expect(authLandingUrl('register')).toBe('/?auth=register#account');
  const url = new URL(authLandingUrl('login', '/trades?tab=incoming'), 'https://wiki-decks.com');
  expect(url.pathname).toBe('/');
  expect(url.searchParams.get('callbackUrl')).toBe('/trades?tab=incoming');
});

it('recognises the links players send to friends', () => {
  expect(inviteLine('/guilds?invite=abc')).toContain('invited to a guild');
  expect(inviteLine('/auctions?lot=l1&shared=1', 'Moon')).toContain('Moon is up for auction');
  expect(inviteLine('/auctions?lot=l1&shared=1')).toContain('shared an auction');
  // The site's own notices lead there too, for players with an account.
  expect(inviteLine('/auctions?lot=l1')).toBeNull();
  expect(inviteLine('/battle/group/P7APGC')).toContain('invited to a group battle');
  expect(inviteLine('/profile?userId=abc')).toContain('shared their profile');
  expect(inviteLine('/profile?userId=abc&invite=x1')).toContain('A friend invited you');
  for (const path of [null, '/', '/guilds', '/battle', '/battle/abc', '/profile', '/trades?a=b']) {
    expect(inviteLine(path)).toBeNull();
  }
});

it('says which page asked for the sign-in', () => {
  expect(signInLine('/rewards')).toBe('Sign in to see your rewards.');
  expect(signInLine('/battle/abc?x=1')).toBe('Sign in to battle.');
  for (const path of [null, '/', '/card/abc', '/guilds?invite=abc', '/profile?userId=abc']) {
    expect(signInLine(path)).toBeNull();
  }
});
