import { describe, expect, it } from 'vitest';
import type { BattleQuizQuestion } from '@/lib/battles';
import {
  advanceParty,
  PARTY_GRACE_MS,
  articleFactUrl,
  battleCoins,
  battleReadMs,
  isYourMove,
  paidBattleCoins,
  DEFENSE_GRACE_MS,
  DEFENSE_QUESTION_MS,
  expireDefense,
  partyCode,
  partyEligible,
  partyPoints,
  partySameKind,
  PARTY_REACTIONS,
  PARTY_REACTIONS_MAX_PLAYERS,
  answerInParty,
  partyHighlights,
  reactInBattle,
  reactInParty,
  playerToMove,
  publicBattle,
  publicParty,
  resolveDefense,
  revealIfAllAnswered,
  settleTurnTimeout,
  TIMED_OUT,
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
  categories: ['Planets'],
  snippet:
    'Earth is the third planet from the Sun and the only astronomical object known to harbor life. Its surface consists of continents and oceans. The atmosphere protects living organisms from radiation.',
};

const quiz: BattleQuizQuestion[] = ['planet', 'oceans', 'life'].map((topic, i) => ({
  id: `article-${topic}`,
  prompt: `What about its ${topic}?`,
  options: ['a', 'b', 'c', 'd'],
  answerIndex: i as 0 | 1 | 2,
  explanation: `Earth and its ${topic}.`,
}));

function battle(): BattleState {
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

describe('reactions in a 1v1 battle', () => {
  it('keeps the last one of each player until the next turn is played', () => {
    const state = battle();
    const [a, b] = state.players.map((player) => player.id) as [string, string];
    expect(reactInBattle(state, 'deck_selection', a, 0, 1)).toBe(false);
    expect(reactInBattle(state, 'active', a, 0, 1)).toBe(true);
    expect(reactInBattle(state, 'active', a, 0, 1)).toBe(false);
    expect(reactInBattle(state, 'active', a, 0, 3)).toBe(true);
    expect(reactInBattle(state, 'completed', b, 0, 2)).toBe(true);
    expect(publicBattle(state).reactions).toEqual({ [a]: 3, [b]: 2 });
    expect(reactInBattle(state, 'active', b, 1, 2)).toBe(false);
    expect(reactInBattle(state, 'active', b, 0, PARTY_REACTIONS.length)).toBe(false);
    state.history.push({} as BattleState['history'][number]);
    state.history[0]!.card = card;
    expect(publicBattle(state).reactions).toEqual({});
  });
  it('knows whose move it is', () => {
    const state = battle();
    const [a, b] = state.players.map((player) => player.id) as [string, string];
    state.turnUserId = a;
    state.pending = null;
    const view = { ...publicBattle(state), status: 'active' };
    expect([isYourMove(view, a), isYourMove(view, b)]).toEqual([true, false]);
    expect(isYourMove({ ...view, status: 'completed' }, a)).toBe(false);
    expect(isYourMove({ ...view, status: 'pending' }, a)).toBe(false);
  });
  it('has nobody to send one to when the rival is run by the game', () => {
    const state = battle();
    state.players[1].isBot = true;
    expect(reactInBattle(state, 'active', state.players[0].id, 0, 1)).toBe(false);
  });
});

describe('reference battle rules', () => {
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
  it('never exposes unanswered keys, pre-generated quizzes, article text, or unopened questions', () => {
    const state = battle();
    const view = publicBattle(state);
    expect(JSON.stringify(view)).not.toContain('answerIndex');
    expect(JSON.stringify(view)).not.toContain('snippet');
    // A category such as "1815 births" is an answer too.
    expect(JSON.stringify(view)).not.toContain('categories');
    expect(view).not.toHaveProperty('quizzes');
    // Nothing is shown until the defender opens the first question.
    expect(view.pending).toMatchObject({ total: 3, openedAt: null, deadline: null, questions: [] });
    state.pending!.openedAt = 1_000;
    expect(publicBattle(state).pending).toMatchObject({
      openedAt: 1_000,
      deadline: 1_000 + DEFENSE_QUESTION_MS,
    });
    expect(publicBattle(state).pending!.questions.map((q) => q.id)).toEqual([
      state.quizzes.c1![0]!.id,
    ]);
  });
  it('sends an explanation only with an answered question', () => {
    const state = battle();
    state.quizzes.c1 = state.quizzes.c1!.map((q) => ({ ...q, explanation: `Why ${q.id}` }));
    state.pending!.openedAt = 1_000;
    expect(JSON.stringify(publicBattle(state))).not.toContain('Why');
    const [first] = state.quizzes.c1;
    state.pending!.answers.push({
      questionId: first!.id,
      submitted: first!.answerIndex,
      correctOption: first!.answerIndex,
    });
    const questions = publicBattle(state).pending!.questions;
    expect(questions[0]).toMatchObject({ explanation: `Why ${first!.id}` });
    expect(questions[1]).not.toHaveProperty('explanation');
  });
  it('counts a question left open past its clock as a miss and resolves the turn', () => {
    const state = battle();
    state.quizzes.c1 = state.quizzes.c1!.slice(0, 1);
    expect(expireDefense(state, 50_000)).toEqual({ changed: false, ended: false });
    state.pending!.openedAt = 1_000;
    const deadline = 1_000 + DEFENSE_QUESTION_MS + DEFENSE_GRACE_MS;
    expect(expireDefense(state, deadline)).toEqual({ changed: false, ended: false });
    expect(expireDefense(state, deadline + 1)).toEqual({ changed: true, ended: false });
    expect(state.pending).toBeNull();
    expect(state.history[0]).toMatchObject({ correct: 0, total: 1, damage: card.atk });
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
  it('waits the full fifteen seconds, a moment for late answers, and includes absent players in the denominator', () => {
    const state = party(11);
    state.answers = { p0: 0, p1: 1 };
    expect(advanceParty(state, QUESTION_MS + PARTY_GRACE_MS - 1)).toBe(false);
    expect(advanceParty(state, QUESTION_MS + PARTY_GRACE_MS)).toBe(true);
    expect(state.phase).toBe('reveal');
    expect(state.players[0]!.score).toBe(30);
    expect(state.players[1]!.score).toBe(0);
    expect(state.reveal).toMatchObject({ points: 30, answeredTotal: 2, counts: [1, 1, 0, 0] });
    advanceParty(state, QUESTION_MS + PARTY_GRACE_MS + 1);
    expect(state.players[0]!.score).toBe(30);
  });
  it('shows the answer early only once every player has given one', () => {
    const state = party();
    state.answers = { p0: 0, p1: 2 };
    expect(revealIfAllAnswered(state, 5000)).toBe(false);
    expect(state.phase).toBe('question');
    state.answers.p2 = 0;
    expect(revealIfAllAnswered(state, 5000)).toBe(true);
    expect(state).toMatchObject({ phase: 'reveal', endsAt: 5000 + REVEAL_MS });
    const scores = state.players.map((player) => player.score);
    expect(scores).toEqual([10, 0, 10]);
    // a late second call must not pay the same question twice
    expect(revealIfAllAnswered(state, 6000)).toBe(false);
    expect(state.players.map((player) => player.score)).toEqual(scores);
  });
  it('stops waiting for a player who let three questions in a row pass, until they answer again', () => {
    const state = party();
    state.questions = Array.from({ length: 8 }, () => state.questions[0]!);
    const play = (...ids: string[]) => {
      const opened = state.endsAt! - QUESTION_MS;
      for (const id of ids) state.answers[id] = 0;
      const early = revealIfAllAnswered(state, opened + 5000);
      if (!early) advanceParty(state, opened + QUESTION_MS + PARTY_GRACE_MS);
      expect(state.phase).toBe('reveal');
      advanceParty(state, state.endsAt!);
      return early;
    };
    expect([play('p0', 'p1'), play('p0', 'p1'), play('p0', 'p1')]).toEqual([false, false, false]);
    expect(play('p0', 'p1')).toBe(true);
    // Away or not, an answer given in time still counts.
    expect(play('p2', 'p0', 'p1')).toBe(true);
    expect(state.players[2]!.score).toBe(10);
    // Back in the game: waited for again.
    expect(play('p0', 'p1')).toBe(false);
  });
  it('advances without the host, clears answers, and finishes after the last reveal', () => {
    const state = party();
    state.answers.p0 = 0;
    advanceParty(state, QUESTION_MS + PARTY_GRACE_MS + REVEAL_MS);
    expect(state).toMatchObject({
      phase: 'question',
      index: 1,
      answers: {},
      reveal: null,
      endsAt: 2 * QUESTION_MS + PARTY_GRACE_MS + REVEAL_MS,
    });
    advanceParty(state, 2 * (QUESTION_MS + PARTY_GRACE_MS + REVEAL_MS));
    expect(state.phase).toBe('finished');
    expect(state.endsAt).toBeNull();
    expect(state.players[0]!.score).toBe(20);
  });
  it('takes one reaction a player to the answer on screen, and forgets them at the next question', () => {
    const state = party();
    expect(reactInParty(state, 'p0', 0, 1)).toBe(false); // the question is still open
    advanceParty(state, QUESTION_MS + PARTY_GRACE_MS);
    expect(publicParty(state, 'p0').reactions).toEqual({});
    expect(reactInParty(state, 'p0', 0, 1)).toBe(true);
    expect(reactInParty(state, 'p0', 0, 2)).toBe(true);
    expect(reactInParty(state, 'p1', 0, 2)).toBe(true);
    expect(reactInParty(state, 'p1', 0, PARTY_REACTIONS.length)).toBe(false);
    expect(reactInParty(state, 'p1', 1, 0)).toBe(false);
    expect(publicParty(state, 'p1').reactions).toEqual({ p0: 2, p1: 2 });
    expect(publicParty(state, 'outsider').reactions).toBeNull();
    advanceParty(state, state.endsAt!);
    expect(state.reactions).toBeUndefined();
    expect(publicParty(state, 'p0').reactions).toBeNull();
  });
  it('tells the moments of the game once it has ended', () => {
    const state = party();
    const titles = ['Octopus', 'Moon', 'Paris', 'Chess'];
    state.questions = titles.map((title) => ({
      ...state.questions[0]!,
      card: { ...state.questions[0]!.card, title },
    }));
    // Each player's answer (0 is right) and the seconds taken over it, question by question.
    const game: Array<Array<[answer: number, seconds: number]>> = [
      [[0, 4], [0, 2], [1, 1]],
      [[0, 6], [0, 3], [1, 1]],
      [[0, 5], [1, 1], [1, 1]],
      [[1, 1], [0, 1], [0, 9]],
    ]; // prettier-ignore
    for (const answers of game) {
      expect(publicParty(state, 'p0').highlights).toEqual([]);
      const opened = state.endsAt! - QUESTION_MS;
      answers.forEach(([answer, s], i) => answerInParty(state, `p${i}`, answer, opened + s * 1000));
      // Sent twice: the first choice stands.
      answerInParty(state, 'p0', 3, opened + 14_000);
      revealIfAllAnswered(state, opened + 14_000);
      advanceParty(state, state.endsAt!);
    }
    expect(state.phase).toBe('finished');
    expect(publicParty(state, 'outsider').highlights).toEqual([
      { kind: 'fastest', who: 'P1', detail: '2.0 s per right answer' },
      { kind: 'streak', who: 'P0', detail: '3 right in a row' },
      { kind: 'alone', who: 'P0', detail: 'The only one to know an answer' },
      { kind: 'toughest', who: 'Paris', detail: 'Only 1 of 3 knew it' },
    ]);
    expect(publicParty(state, 'p0').recap.map((q) => q.right)).toEqual([2, 2, 1, 2]);
    expect(publicParty(state, 'p0').recap.map((q) => q.knew)).toEqual([true, true, true, false]);
    // A game that was running when answers began to be noted says nothing rather than half of it.
    state.tallies!.p0!.marks = 'yn';
    expect(publicParty(state, 'p0').recap.map((q) => q.knew)).toEqual([null, null, null, null]);
  });
  it('has no highlight to tell when nobody stood out, or the game is an old one', () => {
    const state = party();
    advanceParty(state, 10 * QUESTION_MS);
    expect(state.phase).toBe('finished');
    expect(partyHighlights(state)).toEqual([
      { kind: 'toughest', who: state.questions[0]!.card.title, detail: 'Nobody knew it' },
    ]);
    delete state.tallies;
    expect(partyHighlights(state)).toEqual([]);
  });
  it('has no reactions in a crowd', () => {
    const state = party(PARTY_REACTIONS_MAX_PLAYERS + 1);
    advanceParty(state, QUESTION_MS + PARTY_GRACE_MS);
    expect(state.phase).toBe('reveal');
    expect(publicParty(state, 'p0').reactions).toBeNull();
    expect(reactInParty(state, 'p0', 0, 0)).toBe(false);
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
    advanceParty(state, QUESTION_MS + PARTY_GRACE_MS);
    expect(publicParty(state, 'p0').reveal!.correctOption).toBe(0);
    expect(publicParty(state, 'outsider').reveal).toBeNull();
  });
  it('shows the explanation only once the question closes', () => {
    const state = party();
    state.questions[0]!.quiz.explanation = 'The answer is a, because the article says so.';
    expect(publicParty(state, 'p0').question!.quiz.explanation).toBeNull();
    advanceParty(state, QUESTION_MS + PARTY_GRACE_MS);
    expect(publicParty(state, 'p0').question!.quiz.explanation).toBe(
      'The answer is a, because the article says so.',
    );
  });
});

describe('group recap', () => {
  it('ranks by score, and players level on points share a place', () => {
    const state = party();
    state.players = (
      [
        ['d', 10],
        ['c', 30],
        ['b', 50],
        ['a', 30],
      ] as const
    ).map(([id, score]) => ({ id, username: id, card, score }));
    expect(publicParty(state, 'a').ranking.map((one) => [one.id, one.rank])).toEqual([
      ['b', 1],
      ['a', 2],
      ['c', 2],
      ['d', 4],
    ]);
  });
  it('shows everyone’s card in the waiting room, then only your own', () => {
    const state = party();
    const seen = () =>
      publicParty(state, 'p0')
        .players.filter((one) => one.card)
        .map((one) => one.id);
    state.players.forEach((one) => (one.card = card));
    expect(seen()).toEqual(['p0']);
    state.phase = 'lobby';
    expect(seen()).toEqual(state.players.filter((one) => one.card).map((one) => one.id));
    expect(seen().length).toBeGreaterThan(1);
  });
  it('gives the answers only once the game is over, and only to who played', () => {
    const state = party();
    state.phase = 'reveal';
    expect(publicParty(state, 'p0').recap).toEqual([]);
    state.phase = 'finished';
    expect(publicParty(state, 'outsider').recap).toEqual([]);
    const recap = publicParty(state, 'p0').recap;
    expect(recap).toHaveLength(state.questions.length);
    const { quiz } = state.questions[0]!;
    expect(recap[0]).toMatchObject({ answer: quiz.options[quiz.answerIndex] });
  });
});

describe('battleCoins', () => {
  const attack = [{}];
  it('pays 50 to the winner and 10 to the loser of a played-out battle', () => {
    const state = { winnerId: 'a', reason: 'ko' as const, history: attack };
    expect(battleCoins(state, 'a')).toBe(50);
    expect(battleCoins(state, 'b')).toBe(10);
  });
  it('pays nothing on a draw', () => {
    expect(battleCoins({ winnerId: null, reason: 'hp', history: attack }, 'a')).toBe(0);
  });
  it('never pays the player who forfeits', () => {
    const state = { winnerId: 'b', reason: 'forfeit' as const, history: attack };
    expect(battleCoins(state, 'a')).toBe(0);
    expect(battleCoins(state, 'b')).toBe(50);
  });
  it('pays a quarter of a repeated battle, and nothing of a friendly one', () => {
    const state = {
      winnerId: 'a',
      reason: 'ko' as const,
      history: attack,
      practice: ['a', 'b'],
    };
    expect(paidBattleCoins(state, 'a')).toBe(0);
    expect(paidBattleCoins({ ...state, reducedPay: true }, 'a')).toBe(13);
    expect(paidBattleCoins({ ...state, reducedPay: true }, 'b')).toBe(3);
    expect(paidBattleCoins({ ...state, practice: [] }, 'a')).toBe(50);
    expect(paidBattleCoins({ ...state, practice: [], scoreOnly: ['a'] }, 'a')).toBe(0);
  });
  it('pays no one for a forfeit before the first attack', () => {
    const state = { winnerId: 'b', reason: 'forfeit' as const, history: [] };
    expect(battleCoins(state, 'a')).toBe(0);
    expect(battleCoins(state, 'b')).toBe(0);
  });
});

describe('turn clock', () => {
  const fighterOf = (id: string) => ({ id, username: id, deck: [], hp: 1, maxHp: 1, used: [] });
  const base = (): BattleState => ({
    players: [fighterOf('a'), fighterOf('b')],
    turnUserId: 'a',
    quizzes: {},
    pending: null,
    history: [],
    winnerId: null,
    reason: null,
  });
  it('waits on the defender during an attack and on the turn holder otherwise', () => {
    const state = base();
    expect(playerToMove(state)).toBe('a');
    state.pending = { cardId: 'x', attackerId: 'a', answers: [] };
    expect(playerToMove(state)).toBe('b');
  });
  it('cancels an unaccepted invitation and draws when nobody has attacked', () => {
    expect(settleTurnTimeout(base(), 'pending')).toEqual({ status: 'cancelled', pay: false });
    const picking = base();
    expect(settleTurnTimeout(picking, 'deck_selection')).toEqual({
      status: 'completed',
      pay: false,
    });
    expect(picking).toMatchObject({ winnerId: null, reason: 'timeout', turnUserId: null });
    const firstTurn = base();
    expect(settleTurnTimeout(firstTurn, 'active').pay).toBe(false);
    expect(firstTurn.winnerId).toBeNull();
  });
  it('makes the idle player lose once an attack exists, and pays only the winner', () => {
    const state = base();
    state.pending = { cardId: 'x', attackerId: 'a', answers: [] };
    expect(settleTurnTimeout(state, 'active')).toEqual({ status: 'completed', pay: true });
    expect(state).toMatchObject({ winnerId: 'a', reason: 'timeout', pending: null });
    expect(battleCoins(state, 'a')).toBe(50);
    expect(battleCoins(state, 'b')).toBe(0);
  });
});

describe('learning recap', () => {
  it('links to the article with the answer as a text fragment', () => {
    expect(articleFactUrl({ title: 'Earth' }, 'third planet')).toBe(
      'https://en.wikipedia.org/wiki/Earth#:~:text=third%20planet',
    );
    expect(
      articleFactUrl({ title: 'Jay-Z (rapper)', wikiTitle: 'Jay-Z' }, 'Roc-A-Fella, Inc. & co'),
    ).toBe('https://en.wikipedia.org/wiki/Jay-Z#:~:text=Roc%2DA%2DFella%2C%20Inc.%20%26%20co');
    expect(articleFactUrl({ title: 'New York City' }, '  ')).toBe(
      'https://en.wikipedia.org/wiki/New_York_City',
    );
  });

  it('keeps each answered question in the turn history', () => {
    const state = battle();
    const quiz = state.quizzes.c1!;
    state.pending!.answers = quiz.map((q, i) => ({
      questionId: q.id,
      submitted: i === 0 ? TIMED_OUT : i === 1 ? (q.answerIndex + 1) % 4 : q.answerIndex,
      correctOption: q.answerIndex,
    }));
    resolveDefense(state);
    const review = state.history[0]!.review!;
    expect(review).toHaveLength(quiz.length);
    expect(review[0]).toMatchObject({
      chosen: null,
      correct: false,
      answer: quiz[0]!.options[quiz[0]!.answerIndex],
    });
    expect(review[1]).toMatchObject({
      correct: false,
      chosen: quiz[1]!.options[(quiz[1]!.answerIndex + 1) % 4],
    });
    expect(review[2]).toMatchObject({ correct: true, prompt: quiz[2]!.prompt });
    expect(review[2]!.explanation).toBe('Earth and its life.');
  });

  it('shows what was picked even when it was the first option', () => {
    const state = battle();
    state.pending!.answers = state.quizzes.c1!.map((q) => ({
      questionId: q.id,
      submitted: 0,
      correctOption: q.answerIndex,
    }));
    resolveDefense(state);
    expect(state.history[0]!.review!.map((r) => r.chosen)).toEqual(['a', 'a', 'a']);
  });
});

describe('publicBattle deck privacy', () => {
  it('hides the other deck from a viewer during deck selection, but says it is ready', () => {
    const card = {
      id: 'c1',
      copyId: 'copy-1',
      title: 'Ada Lovelace',
      snippet: 'secret',
      description: 'secret too',
    } as unknown as BattleState['players'][number]['deck'][number];
    const state = {
      players: [
        { id: 'a', username: 'A', deck: [card], hp: 1, maxHp: 1, used: [] },
        { id: 'b', username: 'B', deck: [card], hp: 1, maxHp: 1, used: [] },
      ],
      turnUserId: null,
      quizzes: {},
      pending: null,
      history: [],
      winnerId: null,
      reason: null,
    } as unknown as BattleState;
    const view = publicBattle(state, { hideOpponentDecksFor: 'a' });
    expect(view.players[0]!.deck).toHaveLength(1);
    expect(view.players[1]!.deck).toHaveLength(0);
    expect(view.players[1]!.deckReady).toBe(true);
    expect(publicBattle(state).players[1]!.deck).toHaveLength(1);
  });
});

describe('battleReadMs', () => {
  const view = (over: object, rivalIsBot = false) =>
    ({
      status: 'active',
      turnUserId: 'me',
      pending: null,
      players: [
        { id: 'me', deckReady: true },
        { id: 'rival', deckReady: true, isBot: rivalIsBot },
      ],
      ...over,
    }) as unknown as Parameters<typeof battleReadMs>[0];
  const attack = (attackerId: string, openedAt: number | null = null) => ({
    pending: { attackerId, openedAt },
    turnUserId: null,
  });

  it('asks every two seconds while the rival has to move', () => {
    expect(battleReadMs(null, 'me', true)).toBe(2_000);
    expect(battleReadMs(view({ status: 'pending' }), 'me', true)).toBe(2_000);
    expect(battleReadMs(view({ turnUserId: 'rival' }), 'me', true)).toBe(2_000);
    expect(battleReadMs(view(attack('me')), 'me', true)).toBe(2_000);
    expect(battleReadMs(view({ status: 'deck_selection' }), 'me', true)).toBe(2_000);
  });

  it('asks less on your own move, and hardly at all against a bot', () => {
    expect(battleReadMs(view({}), 'me', true)).toBe(10_000);
    expect(battleReadMs(view(attack('rival', 1)), 'me', true)).toBe(10_000);
    expect(battleReadMs(view({}, true), 'me', true)).toBe(30_000);
    expect(battleReadMs(view(attack('rival'), true), 'me', true)).toBe(30_000);
    // The open question has a clock.
    expect(battleReadMs(view(attack('rival', 1), true), 'me', true)).toBe(10_000);
  });

  it('slows down once nothing has changed for a while', () => {
    expect(battleReadMs(view({ turnUserId: 'rival' }), 'me', false)).toBe(30_000);
  });
});

it('lets a longer group game ask more questions of one kind', () => {
  expect([1, 5, 10, 15].map(partySameKind)).toEqual([1, 1, 2, 3]);
});
