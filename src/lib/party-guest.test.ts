import { expect, it } from 'vitest';

import {
  guestOwnName,
  guestPlayerName,
  isPartyGuestId,
  PARTY_VISITOR_ID,
  partyGuestId,
  readGuestName,
} from './party-guest';
import { USERNAME_PATTERN } from './username';

it('takes the names a player could take, and no other', () => {
  expect(readGuestName(' Anna ')).toEqual({ ok: true, name: 'Anna' });
  for (const name of ['', 'Al', 'x'.repeat(25), 'An na', '<b>x</b>', undefined, 7])
    expect(readGuestName(name)).toMatchObject({ ok: false });
  for (const name of ['admin', 'WikiDecks_Team', 'JeanPNJ'])
    expect(readGuestName(name)).toMatchObject({
      ok: false,
      error: expect.stringContaining('word'),
    });
  expect(readGuestName('Boss', 'boss')).toMatchObject({ ok: false });
});

it('shows a guest under a name no player can have', () => {
  expect(guestPlayerName('Anna')).toBe('Anna (guest)');
  expect(USERNAME_PATTERN.test(guestPlayerName('Anna'))).toBe(false);
  expect(guestOwnName('Anna (guest)')).toBe('Anna');
  expect(guestOwnName('Anna')).toBe('Anna');
});

it('tells guests from players by their id', () => {
  expect(isPartyGuestId(partyGuestId('ab12'))).toBe(true);
  expect(isPartyGuestId(PARTY_VISITOR_ID)).toBe(true);
  for (const id of ['cmb0guest', '3f2b9c1e-0000-4000-8000-000000000000'])
    expect(isPartyGuestId(id)).toBe(false);
});
