import { describe, expect, it } from 'vitest';

import { recentBattleLine } from './recent-battles';
import type { BattleCard, BattleState, BattleTurn } from './wiki-battle';

const card = (title: string, extra: Partial<BattleCard> = {}) =>
  ({ copyId: `copy-${title}`, id: `card-${title}`, title, ...extra }) as BattleCard;

const turn = (attackerId: string, damage: number, c = card('Moon')): BattleTurn => ({
  attackerId,
  defenderId: attackerId === 'a' ? 'b' : 'a',
  card: c,
  correct: damage > 0 ? 0 : 2,
  total: 2,
  damage,
  hpBefore: 100,
  hpAfter: 100 - damage,
});

function state(overrides: Partial<BattleState> = {}): BattleState {
  return {
    players: [
      { id: 'a', username: 'Ada', deck: [], hp: 30, maxHp: 120, used: [] },
      { id: 'b', username: 'Bo', deck: [], hp: 0, maxHp: 100, used: [] },
    ],
    turnUserId: null,
    quizzes: {},
    pending: null,
    history: [turn('a', 40), turn('b', 90), turn('a', 60, card('Sun'))],
    winnerId: 'a',
    reason: 'ko',
    ...overrides,
  };
}

const ended = new Date('2026-12-17T06:00:00Z');

describe('recentBattleLine', () => {
  it('names winner, loser, the knockout card and the HP left', () => {
    expect(recentBattleLine('w1', state(), ended)).toEqual({
      id: 'w1',
      winner: { id: 'a', username: 'Ada' },
      loser: { id: 'b', username: 'Bo' },
      reason: 'ko',
      winnerHpPercent: 25,
      decisiveCard: 'Sun',
      endedAt: '2026-12-17T06:00:00.000Z',
    });
  });

  it('skips battles with no attack or no winner', () => {
    expect(recentBattleLine('w', state({ history: [] }), ended)).toBeNull();
    expect(recentBattleLine('w', state({ winnerId: null, reason: null }), ended)).toBeNull();
  });

  it('hides a sensitive decisive card and has none for a forfeit', () => {
    const sensitive = state({ history: [turn('a', 90, card('Secret', { isSensitive: true }))] });
    expect(recentBattleLine('w', sensitive, ended)?.decisiveCard).toBeNull();
    expect(recentBattleLine('w', state({ reason: 'forfeit' }), ended)?.decisiveCard).toBeNull();
  });

  it('shows a battle won when the other player let their turn run out', () => {
    const line = recentBattleLine('w', state({ reason: 'timeout' }), ended);
    expect(line?.reason).toBe('timeout');
    expect(line?.decisiveCard).toBeNull();
  });
});
