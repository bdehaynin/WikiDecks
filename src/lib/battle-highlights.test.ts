import { describe, expect, it } from 'vitest';

import { battleHighlights, rematchTarget, type HighlightTurn } from '@/lib/battle-highlights';

const turn = (over: Partial<HighlightTurn>): HighlightTurn => ({
  attackerId: 'a',
  defenderId: 'b',
  damage: 0,
  correct: 3,
  total: 3,
  card: { copyId: 'c1', title: 'Moon' },
  ...over,
});

describe('battleHighlights', () => {
  it('finds each player biggest hit, damage and perfect defenses', () => {
    const history = [
      turn({ damage: 400, correct: 2, card: { copyId: 'x', title: 'Mars' } }),
      turn({ attackerId: 'b', defenderId: 'a', damage: 900, correct: 1 }),
      turn({ damage: 1200, correct: 0, card: { copyId: 'y', title: 'Jupiter' } }),
      turn({ attackerId: 'b', defenderId: 'a', damage: 0, correct: 3 }),
    ];
    const result = battleHighlights(history, ['a', 'b'], 'a', 'hp');
    const [a, b] = result.players;
    expect(a!.biggestHit).toEqual({ turnIndex: 2, damage: 1200, cardTitle: 'Jupiter' });
    expect(a!.damageDealt).toBe(1600);
    expect(a!.perfectDefenses).toBe(1);
    expect(b!.biggestHit?.damage).toBe(900);
    expect(b!.perfectDefenses).toBe(0);
    expect(result.decisiveTurnIndex).toBe(2);
  });

  it('counts the longest run of right answers across defenses', () => {
    const history = [
      turn({ review: [{ correct: true }, { correct: true }, { correct: false }] }),
      turn({ attackerId: 'b', defenderId: 'a', review: [{ correct: false }] }),
      turn({ review: [{ correct: true }, { correct: true }, { correct: true }] }),
      turn({ review: [{ correct: true }, { correct: false }] }),
    ];
    const [, b] = battleHighlights(history, ['a', 'b'], null, 'hp').players;
    // The streak carries over from one defense to the next: 3 + 1.
    expect(b!.bestStreak).toBe(4);
  });

  it('falls back to right answers first for turns stored without a review', () => {
    const [, b] = battleHighlights(
      [turn({ correct: 2, total: 3 })],
      ['a', 'b'],
      null,
      'hp',
    ).players;
    expect(b!.bestStreak).toBe(2);
  });

  it('marks the knockout blow as decisive', () => {
    const history = [
      turn({ damage: 3000 }),
      turn({ attackerId: 'b', defenderId: 'a', damage: 100 }),
      turn({ damage: 50 }),
    ];
    expect(battleHighlights(history, ['a', 'b'], 'a', 'ko').decisiveTurnIndex).toBe(2);
  });

  it('has no decisive card for a draw or a forfeit', () => {
    const history = [turn({ damage: 500 })];
    expect(battleHighlights(history, ['a', 'b'], null, 'hp').decisiveTurnIndex).toBeNull();
    expect(battleHighlights(history, ['a', 'b'], 'a', 'forfeit').decisiveTurnIndex).toBeNull();
  });

  it('has no biggest hit when every attack was defended', () => {
    const [a] = battleHighlights([turn({ damage: 0 })], ['a', 'b'], 'a', 'hp').players;
    expect(a!.biggestHit).toBeNull();
  });
});

describe('rematchTarget', () => {
  it('challenges a player again', () => {
    expect(rematchTarget({ id: 'u1', username: 'Lea' }, '_PNJ')).toEqual({
      kind: 'challenge',
      opponentId: 'u1',
    });
  });

  it('starts a new quick match against a bot', () => {
    expect(rematchTarget({ id: 'bot', username: 'NobleAtlas_PNJ' }, '_PNJ')).toEqual({
      kind: 'quick',
    });
  });
});
