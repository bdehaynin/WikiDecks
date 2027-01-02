import { expect, it } from 'vitest';

import { invitationOf } from './invitation';

it('tells an invitation from any other page', () => {
  expect(invitationOf('/guilds?invite=abc')).toBe('guild');
  expect(invitationOf('/guilds?ref=reddit&invite=abc')).toBe('guild');
  expect(invitationOf('/battle/group/K7QX')).toBe('group');
  expect(invitationOf('/profile?userId=abc')).toBe('profile');
  for (const page of [
    '',
    '/guilds',
    '/battle',
    '/profile',
    '/trades',
    'https://x.test/guilds?invite=a',
  ]) {
    expect(invitationOf(page)).toBeNull();
  }
});
