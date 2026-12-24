import { describe, expect, it } from 'vitest';
import {
  advanceParty,
  PARTY_GRACE_MS,
  articleFactUrl,
  articleQuiz,
  battleCoins,
  clozeSentences,
  DEFENSE_GRACE_MS,
  DEFENSE_QUESTION_MS,
  expireDefense,
  partyCode,
  partyEligible,
  partyPoints,
  playerToMove,
  publicBattle,
  publicParty,
  resolveDefense,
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

/** Repeatable draws. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}
/** Every question a text can give, over many draws. */
function allQuestions(title: string, snippet: string) {
  return Array.from({ length: 60 }, (_, seed) =>
    articleQuiz({ title, snippet } as BattleCard, seeded(seed + 1), 3),
  ).flat();
}
const answerOf = (q: { options: readonly string[]; answerIndex: number }) =>
  q.options[q.answerIndex]!;

describe('questions a player can trust', () => {
  it('never offers two words that are both true, or the plural of the answer', () => {
    const questions = [
      ...allQuestions('Rancirov', 'Rancirov is a municipality in the north of the country there.'),
      ...allQuestions('Akershus', 'It is a museum located at the old fort by the water there.'),
      ...allQuestions('Coxheath', 'It is a village with villages of the same sort around it here.'),
    ];
    expect(questions.length).toBeGreaterThan(0);
    for (const { options } of questions) {
      for (const pair of [
        ['municipality', 'community'],
        ['located', 'situated'],
        ['village', 'villages'],
      ])
        expect(pair.every((word) => options.includes(word))).toBe(false);
    }
  });

  it('leaves out a second right answer the article itself supplies', () => {
    const text =
      'The shooting happened at a dance studio in the evening. The attack occurred after the ' +
      'festival. The gunman injured nine people. He was disarmed by a bystander.';
    const questions = allQuestions('Studio attack', text).filter((q) =>
      ['happened', 'occurred'].includes(answerOf(q)),
    );
    expect(questions.length).toBeGreaterThan(0);
    for (const { options } of questions)
      expect(options.includes('happened') && options.includes('occurred')).toBe(false);
  });

  it('does not ask for the year of a figure, or take a distance for a year', () => {
    const questions = [
      ...allQuestions('Tokyo', 'The city had over 14 million residents as of 2023 in total.'),
      ...allQuestions('Stockham', 'As of the 2020 census, the village had a population of 32.'),
      ...allQuestions('Runner', 'She is a famous athlete who won the 1000 m race in the capital.'),
    ];
    expect(questions.length).toBeGreaterThan(0);
    for (const q of questions) expect(answerOf(q)).not.toMatch(/^\d+$/);
  });

  it('offers words of the same kind', () => {
    const questions = allQuestions('Someone', 'He was a novelist and he lived there for long.');
    expect(questions.length).toBeGreaterThan(0);
    for (const { options } of questions)
      for (const option of options)
        expect(['located', 'mountains', 'fighting', 'fortress']).not.toContain(option);
  });

  it('asks different things about a card met again', () => {
    const answers = new Set(
      allQuestions(
        'Someone',
        'He was a novelist born in 1920. He founded a national museum in 1950. The university elected him in 1961.',
      ).map(answerOf),
    );
    expect(answers.size).toBeGreaterThan(3);
  });
});

describe('one-line articles', () => {
  it('borrows wrong options from the other cards only when the article has too few', () => {
    const butterfly = {
      title: 'Neptis matilei',
      snippet: 'Neptis matilei is a butterfly in the Nymphalidae. It is found in Cameroon.',
    } as BattleCard;
    const elsewhere = [
      'The river crosses Mongolia before it reaches the sea. Many boats from Tanzania and Portugal used it.',
    ];
    expect(articleQuiz(butterfly, () => 0.5)).toEqual([]);
    const [question] = articleQuiz(butterfly, () => 0.5, 1, elsewhere);
    expect(question!.prompt).toContain('_____');
    expect(new Set(question!.options).size).toBe(4);
    expect(butterfly.snippet).toContain(question!.options[question!.answerIndex]);
  });
});

describe('a missing country', () => {
  it('sits among countries, and a nationality among nationalities', () => {
    const village = {
      title: 'Kohol',
      snippet: 'Kohol is a village in Rudqat Rural District, East Azerbaijan Province, Iran.',
    } as BattleCard;
    const actor = {
      title: 'Anil Chatterjee',
      snippet: 'Anil Chatterjee was an Indian actor in cinema, born in the city.',
    } as BattleCard;
    const options = (card: BattleCard, answer: string) => {
      const question = allQuestions(card.title, card.snippet).find((q) => answerOf(q) === answer);
      return question?.options.filter((option) => option !== answer) ?? [];
    };
    expect(options(village, 'Iran')).toHaveLength(3);
    for (const option of options(village, 'Iran')) {
      expect(['Roman', 'Cuban', 'German', 'Korean', 'Indian', 'Iranian']).not.toContain(option);
    }
    expect(options(actor, 'Indian')).toHaveLength(3);
    expect(options(actor, 'Indian')).not.toContain('India');
  });
});

describe('blanks the sentence itself would answer', () => {
  const ask = (snippet: string) =>
    articleQuiz({ title: 'Someone', snippet } as BattleCard, () => 0.4);

  it('keeps every year option inside a range, and skips a season', () => {
    const ranges = allQuestions(
      'Someone',
      'From 1957 to 1962, he published poems in a small local journal.',
    ).filter((q) => /^\d{4}$/.test(answerOf(q)));
    expect(ranges.length).toBeGreaterThan(0);
    for (const range of ranges) {
      const years = range.options.map(Number);
      if (answerOf(range) === '1957') expect(Math.max(...years)).toBeLessThanOrEqual(1962);
      else expect(Math.min(...years)).toBeGreaterThanOrEqual(1957);
    }
    const [season] = ask(
      'He was the leading scorer of the 2015–16 season in Portugal and Tanzania.',
    );
    expect(season?.options[season.answerIndex]).not.toBe('2015');
  });

  it('never offers two names for the same people', () => {
    const [question] = ask(
      'It is a song by English band Kaiser Chiefs. The British and Scottish charts listed it. Swedish and Finnish radio played it.',
    );
    const uk = question!.options.filter((o) => ['British', 'English', 'Scottish'].includes(o));
    expect(uk.length).toBeLessThanOrEqual(1);
  });
});

describe('questions whose answer is nearly in the title', () => {
  it('blanks another word first, and still falls back to it', () => {
    const fish = {
      title: 'Pterygoplichthys etentaculatus',
      snippet: 'Pterygoplichthys etantaculatus is a species of armored catfish.',
    } as BattleCard;
    const [question] = articleQuiz(fish, () => 0.5, 1);
    expect(question!.options[question!.answerIndex]).not.toBe('etantaculatus');
    const only = { ...fish, snippet: 'Pterygoplichthys etantaculatus is one of them, it was.' };
    expect(articleQuiz(only, () => 0.5, 1)).toHaveLength(1);
  });
});

describe('reference battle rules', () => {
  it('generates article questions independently of rarity, one per sentence', () => {
    const quiz = articleQuiz(card, () => 0.5);
    expect(quiz).toHaveLength(3);
    expect(new Set(quiz.map((q) => q.id)).size).toBe(3);
    const sentences = clozeSentences(card.snippet);
    quiz.forEach((q) => {
      expect(q.options).toHaveLength(4);
      expect(new Set(q.options).size).toBe(4);
      const answer = q.options[q.answerIndex]!;
      expect(q.prompt).not.toContain(answer);
      expect(card.snippet).toContain(answer);
      // Each question blanks its own sentence, so none shows another's answer.
      const blanked = sentences.filter((s) => q.prompt.includes(s.replace(answer, '_____')));
      expect(blanked).toHaveLength(1);
    });
    expect(articleQuiz({ ...card, rarity: 'LEGENDARY' }, () => 0.5)).toEqual(quiz);
    expect(articleQuiz({ ...card, snippet: card.snippet.split('.')[0]! }, () => 0.5)).toHaveLength(
      1,
    );
  });
  it('blanks years and names with the same kind of wrong option from the article', () => {
    const article = {
      ...card,
      title: 'Marie Curie',
      snippet:
        'Marie Curie was a physicist who moved from Warsaw to Paris in 1891. ' +
        'She married Pierre Curie in 1895 after meeting him through Józef Kowalski. ' +
        'Their daughter Irène Joliot-Curie was born in 1897 and studied with Paul Langevin. ' +
        'In 1903 she shared a prize with Henri Becquerel.',
    };
    expect(articleQuiz(article, seeded(3), 4)).toHaveLength(4);
    const years = allQuestions(article.title, article.snippet).filter((q) =>
      /^\d{4}$/.test(answerOf(q)),
    );
    expect(years.length).toBeGreaterThan(0);
    for (const q of years) {
      // Real years from elsewhere in the article are the preferred wrong options.
      expect([...q.options].sort()).toEqual(['1891', '1895', '1897', '1903']);
      // No wrong option is shown elsewhere in the question.
      for (const option of q.options) {
        if (option !== answerOf(q)) expect(q.prompt).not.toContain(option);
      }
    }
  });
  it('never blanks a year the title shows, and matches “a”/“an” before the blank', () => {
    const season = {
      ...card,
      title: '1996 Currie Cup',
      snippet:
        'The 1996 Currie Cup was the 58th season of the competition in South Africa. ' +
        'Natal won the final against Transvaal at Kings Park in Durban.',
    };
    for (const q of articleQuiz(season, () => 0.5, 3)) {
      expect(q.options[q.answerIndex]).not.toBe('1996');
    }
    const boxer = {
      ...card,
      title: 'Iain Weaver',
      snippet: 'Iain Weaver is an English professional boxer from the city of Leeds.',
    };
    const [question] = articleQuiz(boxer, () => 0.5, 1);
    expect(question!.prompt).toContain('an _____');
    for (const option of question!.options) expect(option).toMatch(/^[AEIOU]/);
  });
  it('splits sentences at real ends only, not initials or abbreviations', () => {
    expect(
      clozeSentences(
        'Robert W. Merkle, Jr. was a U.S. Attorney in Florida. He ran for governor in 1990.',
      ),
    ).toEqual([
      'Robert W. Merkle, Jr. was a U.S. Attorney in Florida.',
      'He ran for governor in 1990.',
    ]);
    expect(clozeSentences('Made between c. 2500 and c. 800 BCE. It is gold.')).toEqual([
      'Made between c. 2500 and c. 800 BCE.',
      'It is gold.',
    ]);
  });
  it('cannot generate a quiz without article text', () => {
    expect(articleQuiz({ ...card, snippet: '' }, () => 0.5)).toEqual([]);
    expect(articleQuiz({ ...card, snippet: '' }, () => 0.5, 3, [card.snippet])).toEqual([]);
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
  it('adds 10% attack to a card linked to another card in its deck', () => {
    const state = battle();
    state.players[0].deck[0] = { ...card, linked: true };
    state.pending!.answers = state.quizzes.c1!.map((q, i) => ({
      questionId: q.id,
      submitted: i === 0 ? (q.answerIndex + 1) % 4 : q.answerIndex,
      correctOption: q.answerIndex,
    }));
    resolveDefense(state);
    // 4,925 ATK becomes 5,418; one wrong answer out of three deals a third.
    expect(state.history[0]).toMatchObject({ correct: 2, total: 3, damage: 1806 });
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

  it('explains a fill-in-the-blank question with its full sentence', () => {
    const [question] = articleQuiz(card, () => 0.5);
    expect(question!.explanation).toMatch(/^The summary reads: “.+”$/);
    expect(question!.explanation).toContain(question!.options[question!.answerIndex]);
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
    expect(review[2]!.explanation).toContain('The summary reads');
  });
});

describe('publicBattle deck privacy', () => {
  it('hides the other deck from a viewer during deck selection, but says it is ready', () => {
    const card = {
      id: 'c1',
      copyId: 'copy-1',
      title: 'Ada Lovelace',
      snippet: 'secret',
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
