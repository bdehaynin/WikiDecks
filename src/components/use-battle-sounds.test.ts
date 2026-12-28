import { describe, expect, it } from 'vitest';

import type { BattleView, PartyView } from '@/lib/wiki-battle';
import { battleSound, partySound } from './use-battle-sounds';

const answer = (right: boolean) => ({
  questionId: 'q',
  submitted: right ? 1 : 0,
  correctOption: 1,
});
const battle = (over: object) =>
  ({
    status: 'active',
    winnerId: null,
    history: [],
    pending: { cardId: 'c', attackerId: 'rival', answers: [] },
    ...over,
  }) as unknown as BattleView;
const defending = (...answers: object[]) =>
  battle({ pending: { cardId: 'c', attackerId: 'rival', answers } });

describe('battleSound', () => {
  it('tells right from wrong on each new answer, for the defender only', () => {
    expect(battleSound(defending(), defending(answer(true)), 'me')).toBe('battleRight');
    expect(battleSound(defending(answer(true)), defending(answer(true), answer(false)), 'me')).toBe(
      'battleWrong',
    );
    expect(battleSound(defending(), defending(answer(true)), 'rival')).toBeNull();
    expect(battleSound(defending(answer(true)), defending(answer(true)), 'me')).toBeNull();
  });

  it('marks a hit, a win, and stays quiet on a perfect defense', () => {
    const turn = (damage: number) => battle({ pending: null, history: [{ damage }] });
    expect(battleSound(defending(answer(false)), turn(500), 'me')).toBe('battleHit');
    expect(battleSound(defending(answer(true)), turn(0), 'me')).toBeNull();
    const won = battle({ status: 'completed', winnerId: 'me', history: [{ damage: 500 }] });
    expect(battleSound(battle({}), won, 'me')).toBe('battleWin');
    expect(battleSound(battle({}), won, 'rival')).toBe('battleHit');
  });
});

describe('partySound', () => {
  const party = (over: object) =>
    ({
      phase: 'question',
      myAnswer: null,
      reveal: null,
      ranking: [],
      ...over,
    }) as unknown as PartyView;
  it('follows each result and the final place', () => {
    const reveal = { correctOption: 2 };
    expect(partySound(party({}), party({ phase: 'reveal', reveal, myAnswer: 2 }), 'me')).toBe(
      'battleRight',
    );
    expect(partySound(party({}), party({ phase: 'reveal', reveal }), 'me')).toBe('battleWrong');
    const over = party({ phase: 'finished', ranking: [{ id: 'me', rank: 1, score: 100 }] });
    expect(partySound(party({ phase: 'reveal' }), over, 'me')).toBe('battleWin');
    expect(partySound(party({ phase: 'reveal' }), over, 'you')).toBeNull();
    expect(partySound(party({}), party({ myAnswer: 1 }), 'me')).toBeNull();
  });
});
