import { describe, expect, it } from 'vitest';

import { battleShareText } from '@/lib/battle-share';

type Battle = Parameters<typeof battleShareText>[0];

const battle = (over: Record<string, unknown> = {}) =>
  ({
    players: [{ id: 'a' }, { id: 'b', username: 'Mira', isBot: false }],
    history: [
      {
        attackerId: 'a',
        defenderId: 'b',
        damage: 900,
        correct: 1,
        total: 3,
        card: { copyId: 'x', title: 'Moon' },
      },
      {
        attackerId: 'b',
        defenderId: 'a',
        damage: 300,
        correct: 2,
        total: 3,
        card: { copyId: 'y', title: 'Mars' },
        review: [{ correct: true }, { correct: false }, { correct: true }],
      },
    ],
    winnerId: 'a',
    reason: 'hp',
    ...over,
  }) as unknown as Battle;

describe('battleShareText', () => {
  it('tells the result, the best attack and the answers, without a question', () => {
    expect(battleShareText(battle(), 'a')).toBe(
      'I won a battle against Mira on WikiDecks!\nBiggest hit: Moon\n🟩⬛🟩',
    );
  });

  it('says a loss and a draw', () => {
    expect(battleShareText(battle({ winnerId: 'b' }), 'a')).toMatch(/^I lost a battle against/);
    expect(battleShareText(battle({ winnerId: null }), 'a')).toMatch(/^I drew a battle against/);
  });

  it('names no opponent run by the game', () => {
    const players = [{ id: 'a' }, { id: 'b', username: 'Mira', isBot: true }];
    expect(battleShareText(battle({ players }), 'a')).toMatch(/^I won a battle on WikiDecks!/);
  });

  it('has nothing to tell about a battle nobody finished', () => {
    expect(battleShareText(battle({ reason: 'forfeit' }), 'a')).toBeNull();
    expect(battleShareText(battle({ reason: 'timeout' }), 'a')).toBeNull();
    expect(battleShareText(battle({ history: [] }), 'a')).toBeNull();
  });
});
