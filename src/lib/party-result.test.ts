import { describe, expect, it } from 'vitest';

import { partyResult, partyShareText, wonParty } from './party-result';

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

describe('partyShareText', () => {
  const ranking = [row('a', 1, 900), row('b', 2, 400), row('c', 3, 0)];
  it('tells the place and the answers known, without the answers', () => {
    expect(partyShareText(ranking, 'a', [true, false, true, true, true, false])).toBe(
      'I came first of 3 players in a group battle on WikiDecks!\n🟩⬛🟩🟩🟩\n⬛',
    );
    expect(partyShareText(ranking, 'b', [true])).toBe(
      'I came 2nd of 3 players in a group battle on WikiDecks.\n🟩',
    );
  });
  it('tells a tie, and a game nobody scored in', () => {
    const level = [row('a', 1, 400), row('b', 1, 400)];
    expect(partyShareText(level, 'b', [])).toBe(
      'I tied for first of 2 players in a group battle on WikiDecks!',
    );
    expect(partyShareText([row('a', 1, 0), row('b', 1, 0)], 'a', [false])).toBe(
      'Nobody scored in my group battle on WikiDecks!',
    );
  });
  it('leaves the squares out of a game that did not note the answers', () => {
    expect(partyShareText(ranking, 'b', [null, null])).not.toContain('\n');
  });
});
