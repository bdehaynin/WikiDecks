import { describe, expect, it } from 'vitest';

import { friendsWaitingEmail, playerNames, type Waiting } from './friends-waiting';

const turn: Waiting = {
  kind: 'turn',
  name: 'Theo',
  path: '/battle/b1',
  ends: new Date('2027-01-09T02:00:00Z'),
};
const trade: Waiting = { kind: 'trade', name: 'June', path: '/trades' };
const request: Waiting = { kind: 'request', name: 'Ana', path: '/friends' };

describe('playerNames', () => {
  it('names up to three players, each once, and counts the rest', () => {
    expect(playerNames(['Ada'])).toBe('Ada');
    expect(playerNames(['Ada', 'Bo', 'Ada'])).toBe('Ada and Bo');
    expect(playerNames(['Ada', 'Bo', 'Cleo'])).toBe('Ada, Bo and Cleo');
    expect(playerNames(['Ada', 'Bo', 'Cleo', 'Dan'])).toBe('Ada, Bo and 2 others');
  });
});

describe('friendsWaitingEmail', () => {
  it('says nothing when nobody waits', () => {
    expect(friendsWaitingEmail([], 'Asia/Tokyo')).toBeNull();
  });

  it('opens the one thing that waits, with its deadline on the player’s clock', () => {
    expect(friendsWaitingEmail([turn], 'America/New_York')).toEqual({
      subject: "It's your turn against Theo on WikiDecks",
      heading: "It's your turn against Theo",
      body: 'Play before 9 PM on Friday to stay in the battle.',
      cta: 'Play my turn',
      path: '/battle/b1',
    });
    expect(friendsWaitingEmail([trade], null)).toMatchObject({
      subject: 'June sent you a trade offer on WikiDecks',
      path: '/trades',
    });
  });

  it('sums up several in one email and opens what ends first', () => {
    const challenge: Waiting = { ...turn, kind: 'challenge', name: 'Bo', path: '/battle/b2' };
    const later: Waiting = {
      ...turn,
      name: 'Cleo',
      path: '/battle/b3',
      ends: new Date('2027-01-09T05:00:00Z'),
    };
    const email = friendsWaitingEmail([request, later, trade, challenge, turn], 'UTC')!;
    expect(email.subject).toBe('Theo, Cleo and 3 others are waiting for you on WikiDecks');
    expect(email.body).toBe(
      "It's your turn in 2 battles, against Theo and Cleo, the first one before 2 AM on Saturday. " +
        'Bo challenged you to a battle. You can accept until 2 AM on Saturday. ' +
        'June sent you a trade offer. Ana wants to be your friend.',
    );
    expect(email.path).toBe('/battle/b1');
  });

  it('is about one player when the same one waits twice', () => {
    const email = friendsWaitingEmail([{ ...request, name: 'Theo' }, turn], 'UTC')!;
    expect(email.heading).toBe('Theo is waiting for you');
  });
});
