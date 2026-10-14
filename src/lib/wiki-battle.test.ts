import { describe, expect, it } from 'vitest';
import {
  advanceParty,
  articleQuiz,
  partyCode,
  partyEligible,
  partyPoints,
  publicBattle,
  publicParty,
  resolveDefense,
  QUESTION_MS,
  REVEAL_MS,
  type BattleCard,
  type BattleState,
  type PartyState,
} from '@/lib/wiki-battle';

const card: BattleCard = {
  id: 'earth',
  copyId: 'c1',
  title: 'Earth',
  image: null,
  rarity: 'COMMON',
  atk: 4925,
  def: 10000,
  snippet:
    'Earth is the third planet from the Sun and the only astronomical object known to harbor life. Its surface consists of continents and oceans. The atmosphere protects living organisms from radiation.',
};

function battle(): BattleState {
  const quiz = articleQuiz(card, () => 0.5);
  return {
    players: [
      {
        id: 'a',
        username: 'Alpha',
        deck: [card, { ...card, copyId: 'c2' }, { ...card, copyId: 'c3' }],
        hp: 10000,
        maxHp: 10000,
        used: [],
      },
      {
        id: 'b',
        username: 'Beta',
        deck: [
          { ...card, copyId: 'd1' },
          { ...card, copyId: 'd2' },
          { ...card, copyId: 'd3' },
        ],
        hp: 10000,
        maxHp: 10000,
        used: [],
      },
    ],
    turnUserId: 'a',
    quizzes: { c1: quiz },
    pending: { attackerId: 'a', cardId: 'c1', answers: [] },
    history: [],
    winnerId: null,
    reason: null,
  };
}
function party(players = 3): PartyState {
  return {
    players: Array.from({ length: players }, (_, i) => ({
      id: `p${i}`,
      username: `P${i}`,
      card: null,
      score: 0,
    })),
    questions: [0, 1].map(() => ({
      card,
      proposedBy: null,
      quiz: { id: 'q', prompt: 'test', options: ['a', 'b', 'c', 'd'], answerIndex: 0 },
    })),
    index: 0,
    phase: 'question',
    endsAt: QUESTION_MS,
    answers: {},
    reveal: null,
  };
}

describe('reference battle rules', () => {
  it('generates three unique article questions independently of rarity, and supports short summaries', () => {
    const quiz = articleQuiz(card, () => 0.5);
    expect(quiz).toHaveLength(3);
    expect(new Set(quiz.map((q) => q.id)).size).toBe(3);
    for (const q of quiz) {
      expect(q.options).toHaveLength(4);
      expect(new Set(q.options).size).toBe(4);
      expect(q.prompt).not.toContain(q.options[q.answerIndex]);
      expect(card.snippet).toContain(q.options[q.answerIndex]);
    }
    expect(articleQuiz({ ...card, rarity: 'LEGENDARY' }, () => 0.5)).toEqual(quiz);
    expect(articleQuiz({ ...card, snippet: card.snippet.split('.')[0]! }, () => 0.5)).toHaveLength(
      3,
    );
  });
  it('cannot generate a quiz without article text', () => {
    expect(articleQuiz({ ...card, snippet: '' }, () => 0.5)).toEqual([]);
  });
  it('waits for all answers, then alternates attacks and spends the card once', () => {
    const state = battle();
    expect(resolveDefense(state)).toBe(false);
    state.pending!.answers = state.quizzes.c1!.map((q, i) => ({
      questionId: q.id,
      submitted: i === 0 ? (q.answerIndex + 1) % 4 : q.answerIndex,
      correctOption: q.answerIndex,
    }));
    expect(resolveDefense(state)).toBe(false);
    expect(state.history[0]).toMatchObject({ correct: 2, total: 3, damage: 1642, hpAfter: 8358 });
    expect(state.players[0].used).toEqual(['c1']);
    expect(state.turnUserId).toBe('b');
    expect(state.pending).toBeNull();
    resolveDefense(state);
    expect(state.history).toHaveLength(1);
  });
  it('matches the observed half-up damage and records overkill while flooring HP', () => {
    const state = battle();
    state.quizzes.c1 = state.quizzes.c1!.slice(0, 2);
    state.players[1].hp = 100;
    state.pending!.answers = state.quizzes.c1.map((q, i) => ({
      questionId: q.id,
      submitted: i ? q.answerIndex : (q.answerIndex + 1) % 4,
      correctOption: q.answerIndex,
    }));
    expect(resolveDefense(state)).toBe(true);
    expect(state.history[0]).toMatchObject({ damage: 2463, hpBefore: 100, hpAfter: 0 });
    expect(state.winnerId).toBe('a');
    expect(state.reason).toBe('ko');
    expect(state.quizzes).toEqual({});
  });
  it('blocks perfect defenses and awards an exact six-turn tie to the last defender', () => {
    const state = battle();
    state.players[0].used = ['c2', 'c3'];
    state.players[1].used = ['d1', 'd2', 'd3'];
    state.pending!.answers = state.quizzes.c1!.map((q) => ({
      questionId: q.id,
      submitted: q.answerIndex,
      correctOption: q.answerIndex,
    }));
    expect(resolveDefense(state)).toBe(true);
    expect(state.history[0]!.damage).toBe(0);
    expect(state.winnerId).toBe('b');
  });
  it('compares HP percentage ahead of raw HP', () => {
    const state = battle();
    state.players[0].hp = 8000;
    state.players[0].maxHp = 20000;
    state.players[1].hp = 5000;
    state.players[0].used = ['c2', 'c3'];
    state.players[1].used = ['d1', 'd2', 'd3'];
    state.pending!.answers = state.quizzes.c1!.map((q) => ({
      questionId: q.id,
      submitted: q.answerIndex,
      correctOption: q.answerIndex,
    }));
    resolveDefense(state);
    expect(state.winnerId).toBe('b');
  });
  it('never exposes unanswered keys, pre-generated quizzes, or article text', () => {
    const state = battle();
    const view = publicBattle(state);
    expect(JSON.stringify(view)).not.toContain('answerIndex');
    expect(JSON.stringify(view)).not.toContain('snippet');
    expect(view).not.toHaveProperty('quizzes');
    expect(view.pending!.questions).toHaveLength(3);
  });
});

describe('reference group rules', () => {
  it.each([
    [1, 11, 30],
    [1, 10, 20],
    [5, 10, 20],
    [6, 10, 10],
    [0, 10, 0],
  ])('awards %i correct of %i participants -> %i points', (correct, total, points) =>
    expect(partyPoints(correct, total)).toBe(points),
  );
  it('uses six unambiguous characters and accepts Rare or higher proposals only', () => {
    expect(partyCode(() => 0)).toBe('AAAAAA');
    expect(partyCode(() => 0.999)).toBe('999999');
    expect(partyEligible('PC')).toBe(false);
    expect(partyEligible('RARE')).toBe(true);
  });
  it('waits the full fifteen seconds and includes absent players in the denominator', () => {
    const state = party(11);
    state.answers = { p0: 0, p1: 1 };
    expect(advanceParty(state, QUESTION_MS - 1)).toBe(false);
    expect(advanceParty(state, QUESTION_MS)).toBe(true);
    expect(state.phase).toBe('reveal');
    expect(state.players[0]!.score).toBe(30);
    expect(state.players[1]!.score).toBe(0);
    expect(state.reveal).toMatchObject({ points: 30, answeredTotal: 2, counts: [1, 1, 0, 0] });
    advanceParty(state, QUESTION_MS + 1);
    expect(state.players[0]!.score).toBe(30);
  });
  it('advances without the host, clears answers, and finishes after the last reveal', () => {
    const state = party();
    state.answers.p0 = 0;
    advanceParty(state, QUESTION_MS + REVEAL_MS);
    expect(state).toMatchObject({
      phase: 'question',
      index: 1,
      answers: {},
      reveal: null,
      endsAt: 2 * QUESTION_MS + REVEAL_MS,
    });
    advanceParty(state, 2 * (QUESTION_MS + REVEAL_MS));
    expect(state.phase).toBe('finished');
    expect(state.endsAt).toBeNull();
    expect(state.players[0]!.score).toBe(20);
  });
  it('catches up overdue games without giving new time to disconnected clients', () => {
    const state = party();
    advanceParty(state, 999999);
    expect(state.phase).toBe('finished');
    expect(state.players.every((p) => p.score === 0)).toBe(true);
  });
  it('reveals keys only after closing and hides quizzes from nonmembers', () => {
    const state = party();
    expect(JSON.stringify(publicParty(state, 'p0'))).not.toContain('answerIndex');
    expect(publicParty(state, 'outsider').question).toBeNull();
    advanceParty(state, QUESTION_MS);
    expect(publicParty(state, 'p0').reveal!.correctOption).toBe(0);
    expect(publicParty(state, 'outsider').reveal).toBeNull();
  });
});
