import { describe, expect, it } from 'vitest';

import { partyResult, wonParty } from './party-result';

const row = (id: string, rank: number, score: number) => ({ id, rank, score });

describe('partyResult', () => {
  it('names the winner and the other places', () => {
    const ranking = [row('a', 1, 900), row('b', 2, 400)];
    expect(partyResult(ranking, 'a')).toBe('You won!');
    expect(partyResult(ranking, 'b')).toBe('You finished 2nd');
    expect(wonParty(ranking, 'a')).toBe(true);
    expect(wonParty(ranking, 'b')).toBe(false);
  });
  it('tells players level at the top that they tied', () => {
    const ranking = [row('a', 1, 400), row('b', 1, 400), row('c', 3, 0)];
    expect(partyResult(ranking, 'b')).toBe('You tied for first!');
    expect(partyResult(ranking, 'c')).toBe('You finished 3rd');
  });
  it('has no winner when nobody scored', () => {
    const ranking = [row('a', 1, 0), row('b', 1, 0)];
    expect(partyResult(ranking, 'a')).toBe('Nobody scored');
    expect(wonParty(ranking, 'a')).toBe(false);
  });
});
