import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    triviaQuestion: {
      createMany: vi.fn(),
      findMany: vi.fn(),
    },
    triviaSeen: { findMany: vi.fn() },
    $executeRaw: vi.fn(),
  },
}));

import { prisma } from '@/lib/prisma';
import {
  buildTriviaCheckPrompt,
  buildTriviaPrompt,
  duplicateQuestionReason,
  generateTriviaForCard,
  markTriviaSeen,
  pickTrivia,
  TRIVIA_BATCH_SIZE,
  triviaPoolTarget,
  triviaSource,
  getTriviaQuestions,
  gradeTriviaAnswers,
  loadTriviaQuizzes,
  obviousQuestionReason,
  stiffWordingReason,
  tooSpecificReason,
  MAX_TRIVIA_SOURCE_CHARS,
  MAX_OPTION_WORDS,
  MAX_QUESTION_WORDS,
  toBattleQuestion,
  withTrivia,
  publicTriviaQuestion,
  TriviaValidationError,
  validateTriviaGeneration,
  withRetries,
  type TriviaSourceCard,
} from './trivia';

const mock = prisma as unknown as {
  triviaQuestion: {
    createMany: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
  };
  triviaSeen: { findMany: ReturnType<typeof vi.fn> };
  $executeRaw: ReturnType<typeof vi.fn>;
};

const card: TriviaSourceCard = {
  id: 'card-1',
  displayTitle: 'Mount Everest',
  extract:
    "Mount Everest is Earth's highest mountain above sea level, located in the Mahalangur Himal sub-range of the Himalayas.",
  snippet: "Earth's highest mountain",
  categories: ['Mountains of Nepal', 'Seven Summits'],
  article: [
    "Mount Everest is Earth's highest mountain above sea level.",
    '',
    '== Geology ==',
    'The summit is made of Ordovician limestone formed in the Tethys Ocean.',
    '',
    '== Climbing ==',
    'Tenzing Norgay and Edmund Hillary made the first confirmed ascent in 1953.',
  ].join('\n'),
};

function question(overrides: Record<string, unknown> = {}) {
  return {
    question: 'Which mountain range contains Mount Everest?',
    options: ['Himalayas', 'Andes', 'Alps', 'Rockies'],
    correctIndex: 0,
    explanation: 'The source text places Everest in the Mahalangur Himal of the Himalayas.',
    difficulty: 'EASY',
    ...overrides,
  };
}

const noSleep = { sleep: async () => {}, baseDelayMs: 0 };

/** `n` questions already stored for the card, unlike `question()` and each other. */
function stored(n: number) {
  const topics = ['glaciers', 'sherpas', 'oxygen', 'permits', 'weather', 'ladders'];
  return Array.from({ length: n }, (_, i) => ({
    question: `Which ${topics[i]} detail applies to expedition ${i}?`,
    options: [`Stored ${i}`, `Other ${i}a`, `Other ${i}b`, `Other ${i}c`],
    correctIndex: 0,
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('validateTriviaGeneration', () => {
  it('accepts a well-formed response', () => {
    const result = validateTriviaGeneration({
      questions: [question(), question({ question: 'Where is Mount Everest located?' })],
    });
    expect(result).toHaveLength(2);
    expect(result[0]?.correctIndex).toBe(0);
  });

  it.each([
    ['three options', question({ options: ['a', 'b', 'c'] })],
    ['five options', question({ options: ['a', 'b', 'c', 'd', 'e'] })],
    ['duplicate options', question({ options: ['Alps', 'alps', 'Andes', 'Rockies'] })],
    ['empty option', question({ options: ['Himalayas', '  ', 'Alps', 'Rockies'] })],
    ['correctIndex out of range', question({ correctIndex: 4 })],
    ['negative correctIndex', question({ correctIndex: -1 })],
    ['fractional correctIndex', question({ correctIndex: 1.5 })],
    ['unknown difficulty', question({ difficulty: 'EXTREME' })],
    ['missing explanation', question({ explanation: '' })],
    ['too-short question', question({ question: 'Where?' })],
  ])('rejects %s', (_label, bad) => {
    expect(() => validateTriviaGeneration({ questions: [bad] })).toThrow(TriviaValidationError);
  });

  it('swaps the em dash for a plain hyphen in text the model wrote', () => {
    const [result] = validateTriviaGeneration({
      questions: [
        question({
          question: 'Which range \u2014 the tallest on Earth \u2014 holds Everest?',
          options: ['Himalayas', 'Alps\u2014Jura', 'Andes', 'Rockies'],
          explanation: 'Everest sits in the Himalayas \u2014 on the Nepal-China border.',
        }),
      ],
    });
    expect(result?.question).toBe('Which range - the tallest on Earth - holds Everest?');
    expect(result?.options[1]).toBe('Alps - Jura');
    expect(result?.explanation).toBe('Everest sits in the Himalayas - on the Nepal-China border.');
  });

  it('rejects a non-object response', () => {
    expect(() => validateTriviaGeneration('not json')).toThrow(TriviaValidationError);
    expect(() => validateTriviaGeneration(null)).toThrow(TriviaValidationError);
  });

  it('rejects a response with no question at all', () => {
    expect(() => validateTriviaGeneration({ questions: [] })).toThrow(TriviaValidationError);
  });

  it('keeps the good questions of a reply that also holds a broken one', () => {
    const good = question({ question: 'Where is Mount Everest located?' });
    const result = validateTriviaGeneration({
      questions: [question({ options: ['a', 'b', 'c'] }), good],
    });
    expect(result.map((kept) => kept.question)).toEqual([good.question]);
  });

  it('keeps them too when the model sent more or fewer than asked', () => {
    expect(validateTriviaGeneration({ questions: [question()] })).toHaveLength(1);
    const three = [question(), question({ question: 'A second valid question?' }), question()];
    expect(validateTriviaGeneration({ questions: three })).toHaveLength(3);
  });
});

describe('buildTriviaPrompt', () => {
  it('grounds the prompt in the whole article and asks for the exact count', () => {
    const prompt = buildTriviaPrompt(card, 3);
    const article = prompt.user.slice(prompt.user.indexOf('ARTICLE TEXT:'));
    expect(article).toContain('Ordovician limestone');
    expect(article).toContain('first confirmed ascent in 1953');
    // The opening holds what the subject is known for, and battles never show it.
    expect(article).toContain("Earth's highest mountain above sea level");
    expect(prompt.user).toContain('exactly 3');
    expect(prompt.user).toContain('Mountains of Nepal');
    expect(prompt.system).toMatch(/Never make the answer guessable from the card title/);
    expect(prompt.system).toMatch(/has a fair chance/);
  });

  it('rules out missing words, exact dates and figures, and obscure names', () => {
    const { system } = buildTriviaPrompt(card, 1);
    expect(system).toMatch(/Never a sentence with a\s+word missing/);
    expect(system).toMatch(/Never ask for an exact date, year/);
    expect(system).toMatch(/Never ask for the name of a minor person/);
  });
});

describe('obviousQuestionReason', () => {
  it('accepts a question whose answer needs knowledge of the topic', () => {
    expect(obviousQuestionReason(question(), card.displayTitle)).toBeNull();
  });

  it.each([
    ['repeats a title word', question({ options: ['Everest Base', 'Andes', 'Alps', 'Rockies'] })],
    ['is the title itself', question({ options: ['mount everest', 'Andes', 'Alps', 'Rockies'] })],
    ['ignores accents and case', question({ options: ['ÉVEREST', 'Andes', 'Alps', 'Rockies'] })],
  ])('rejects an answer that %s', (_label, bad) => {
    expect(obviousQuestionReason(bad, card.displayTitle)).toBe('answer appears in the card title');
  });

  it('rejects questions and options too long to read in 20 seconds', () => {
    const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
    expect(
      obviousQuestionReason(question({ question: `${words(MAX_QUESTION_WORDS)}?` }), 'Everest'),
    ).toBeNull();
    expect(
      obviousQuestionReason(question({ question: `${words(MAX_QUESTION_WORDS + 1)}?` }), 'Everest'),
    ).toBe('question is too long to read in time');
    expect(
      obviousQuestionReason(
        question({ options: [words(MAX_OPTION_WORDS + 1), 'Andes', 'Alps', 'Rockies'] }),
        'Everest',
      ),
    ).toBe('an option is too long to read in time');
  });

  it('rejects an answer that alone repeats a word of the question', () => {
    const turing = {
      question: 'What did Alan Turing propose in 1950 to test whether a machine can converse?',
      correctIndex: 0 as const,
    };
    const reason = 'only the answer repeats a word of the question';
    const ask = (options: [string, string, string, string]) =>
      obviousQuestionReason({ ...turing, options }, 'Artificial intelligence');
    expect(
      ask(['The Turing test', 'The Chinese room', 'The Lovelace test', 'The Halting test']),
    ).toBe(reason);
    expect(ask(['Turing test', 'Turing machine', 'Turing degree', 'Turing pattern'])).toBeNull();
  });

  it('rejects a question whose wording contains its answer', () => {
    const leaky = question({
      question: 'Mount Everest sits in the Himalayas range of which region?',
    });
    expect(obviousQuestionReason(leaky, card.displayTitle)).toBe('answer appears in the question');
  });

  it('does not match answers on partial words', () => {
    const fine = question({
      question: 'Which range is the Himalaya-adjacent Karakoram compared to?',
      options: ['Himalayas', 'Andes', 'Alps', 'Rockies'],
    });
    expect(obviousQuestionReason(fine, card.displayTitle)).toBeNull();
  });

  it.each([
    ['filler option', ['Himalayas', 'Andes', 'Alps', 'None of the above']],
    ['options mix numbers and words', ['Himalayas', 'Andes', 'Alps', '1953']],
    ['options overlap', ['Himalayas', 'Eastern Himalayas', 'Alps', 'Rockies']],
    [
      'options differ too much in length',
      ['Himalayas', 'Andes', 'Alps', 'Ural Mountains of central western Russia'],
    ],
    [
      'answer is much longer than the other options',
      ['Greater Himalayan range', 'Andes', 'Alps', 'Pyrenees'],
    ],
    [
      'answer is the only option that names something',
      ['On the border with Tibet', 'On a high plateau', 'Near a large lake', 'On a lonely island'],
    ],
  ])('rejects wrong options when %s', (reason, options) => {
    expect(obviousQuestionReason(question({ options }), card.displayTitle)).toBe(reason);
  });

  it('rejects wrong years far from the answer, and accepts close ones', () => {
    const years = (options: string[]) =>
      obviousQuestionReason(
        question({ question: 'In which year was the summit first reached?', options }),
        card.displayTitle,
      );
    expect(years(['1953', '1921', '1975', '1500'])).toBe('wrong years are too far from the answer');
    expect(years(['1953', '1921', '1975', '1936'])).toBeNull();
  });

  it('treats punctuated and qualified numbers as numbers', () => {
    const heights = question({
      question: 'How tall is the mountain?',
      options: ['8,849 m', '8,611 m', 'c. 8,000 m', 'About 9,100 m'],
    });
    expect(obviousQuestionReason(heights, card.displayTitle)).toBeNull();
  });
});

describe('tooSpecificReason', () => {
  const ask = (text: string, answer = 'Himalayas') =>
    tooSpecificReason({ question: text, options: [answer, 'b', 'c', 'd'], correctIndex: 0 });

  it.each([
    ['How many crew did this seaplane carry?', 'Four'],
    ['What percentage of ad revenue goes to the uploader?', '55 percent'],
    ['On what date did the company open?', '4 July 1911'],
    ['When did the company open its doors?', 'July 1911'],
    ['Which anniversary did it mark?', '1911'],
    ['The delay before the vote lasted what?', 'Sixteen days'],
  ])('refuses "%s"', (text, answer) => {
    expect(ask(text, answer)).toBe('asks for an exact date or figure');
  });

  it('refuses a sentence with a word missing', () => {
    expect(ask('Everest stands in the _____ of Asia.')).toBe('fill in the blank');
    expect(ask('Complete the sentence: Everest stands in?')).toBe('fill in the blank');
    expect(ask('Everest stands in this range.')).toBe('not a question');
  });

  it.each([
    ['Why did Thailand block YouTube in 2007?', 'A video insulting the king'],
    ['In which decade did it become popular?', '1920s'],
    ['What did AlphaFold learn to predict?', 'The 3D structure of a protein'],
    ['Which novel gave the film its plot?', '1984 by George Orwell'],
    ['Which month-long festival inspired it?', 'Ramadan'],
  ])('accepts "%s"', (text, answer) => {
    expect(ask(text, answer)).toBeNull();
  });
});

describe('withRetries', () => {
  it('retries transient failures and returns the eventual result', async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new Error('429'))
      .mockRejectedValueOnce(new Error('529'))
      .mockResolvedValueOnce('ok');
    await expect(withRetries(fn, { attempts: 3, ...noSleep })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('rethrows the last error once attempts are exhausted', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('still down'));
    await expect(withRetries(fn, { attempts: 2, ...noSleep })).rejects.toThrow('still down');
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

/** A second reading that agrees with whatever `generate` marked as right. */
function agreeing(generate: ReturnType<typeof vi.fn>) {
  return vi.fn(async (prompt: { user: string }) => {
    const replies = await Promise.all(generate.mock.results.map((result) => result.value));
    const written = replies.flatMap(
      (reply) => (reply as { questions: TriviaQuestion[] }).questions,
    );
    const lines = prompt.user.split('\n');
    return {
      answers: lines.flatMap((line, at) => {
        const asked = /^Question (\d+): (.*)$/.exec(line);
        if (!asked) return [];
        const made = written.find((q) => q.question === asked[2])!;
        const shown = lines.slice(at + 1, at + 5).map((option) => option.slice(5));
        return [
          {
            question: Number(asked[1]),
            correct: [shown.indexOf(made.options[made.correctIndex]!)],
            giveaways: [] as number[],
          },
        ];
      }),
    };
  });
}

type TriviaQuestion = { question: string; options: string[]; correctIndex: number };

function fakeClient(response: unknown) {
  const generate = vi.fn(async () => response);
  return { generate, check: agreeing(generate) };
}

describe('generateTriviaForCard quality rules', () => {
  const client = fakeClient;

  it('skips a card with next to no text', async () => {
    const llm = client({ questions: [] });
    const empty = { ...card, article: '', extract: 'A mountain.' };
    const outcome = await generateTriviaForCard({ card: empty, perCard: 3, client: llm });
    expect(outcome).toEqual({ status: 'no_source' });
    expect(llm.generate).not.toHaveBeenCalled();
    expect(mock.triviaQuestion.findMany).not.toHaveBeenCalled();
  });

  it('drops a question that asks for a date', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue(stored(0));
    const dated = question({
      question: 'In which year was the summit first reached?',
      options: ['1953', '1951', '1956', '1949'],
    });
    const outcome = await generateTriviaForCard({
      card,
      perCard: 1,
      client: client({ questions: [dated] }),
      retry: noSleep,
    });
    expect(outcome).toMatchObject({
      inserted: 0,
      rejected: [expect.stringContaining('asks for an exact date or figure')],
    });
  });

  it('drops questions that give their answer away and stores the rest', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue(stored(0));
    mock.triviaQuestion.createMany.mockResolvedValue({ count: 1 });
    const obvious = question({
      question: 'What is the name of this mountain?',
      options: ['Everest', 'K2', 'Denali', 'Kilimanjaro'],
    });
    const outcome = await generateTriviaForCard({
      card,
      perCard: 2,
      client: client({ questions: [question(), obvious] }),
      retry: noSleep,
    });
    expect(outcome).toEqual({
      status: 'generated',
      inserted: 1,
      rejected: ['answer appears in the card title: What is the name of this mountain?'],
    });
    const { data } = mock.triviaQuestion.createMany.mock.calls[0]![0] as {
      data: Array<{ question: string }>;
    };
    expect(data.map((row) => row.question)).toEqual([question().question]);
  });

  it('writes nothing when every question is rejected', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue(stored(0));
    const outcome = await generateTriviaForCard({
      card,
      perCard: 1,
      client: client({ questions: [question({ options: ['Everest', 'K2', 'Denali', 'Lhotse'] })] }),
      retry: noSleep,
    });
    expect(outcome).toMatchObject({ status: 'generated', inserted: 0 });
    expect(mock.triviaQuestion.createMany).not.toHaveBeenCalled();
  });
});

describe('generateTriviaForCard', () => {
  const client = fakeClient;

  it('skips cards that already have enough questions without calling the LLM', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue(stored(5));
    const llm = client({ questions: [] });
    const outcome = await generateTriviaForCard({ card, perCard: 5, client: llm });
    expect(outcome).toEqual({ status: 'skipped', existing: 5, target: 5 });
    expect(llm.generate).not.toHaveBeenCalled();
    expect(mock.triviaQuestion.createMany).not.toHaveBeenCalled();
  });

  it('only requests and stores the shortfall', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue(stored(3));
    mock.triviaQuestion.createMany.mockResolvedValue({ count: 2 });
    const llm = client({
      questions: [
        question({ explanation: 'Everest sits in the Himalayas.' }),
        question({
          question: 'Which sub-range holds the summit?',
          options: ['Mahalangur Himal', 'Karakoram', 'Hindu Kush', 'Pamir'],
          explanation: 'It is one of several sub-ranges along the border.',
        }),
      ],
    });
    const outcome = await generateTriviaForCard({ card, perCard: 5, client: llm, retry: noSleep });
    expect(outcome).toEqual({ status: 'generated', inserted: 2, rejected: [] });
    expect(llm.generate).toHaveBeenCalledWith(
      expect.objectContaining({ user: expect.stringContaining('exactly 2') }),
      2,
    );
    const { data } = mock.triviaQuestion.createMany.mock.calls[0]![0] as {
      data: Array<{ cardId: string }>;
    };
    expect(data).toHaveLength(2);
    expect(data.every((row) => row.cardId === 'card-1')).toBe(true);
  });

  it('stores no more than it asked for when the model sends spare questions', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue(stored(4));
    mock.triviaQuestion.createMany.mockResolvedValue({ count: 1 });
    const spare = question({
      question: 'Which sub-range holds the summit?',
      options: ['Mahalangur Himal', 'Karakoram', 'Hindu Kush', 'Pamir'],
      explanation: 'It is one of several sub-ranges along the border.',
    });
    const llm = client({ questions: [question({ options: ['a', 'b'] }), spare, question()] });
    const outcome = await generateTriviaForCard({ card, perCard: 5, client: llm, retry: noSleep });
    expect(outcome).toEqual({ status: 'generated', inserted: 1, rejected: [] });
    const { data } = mock.triviaQuestion.createMany.mock.calls[0]![0] as {
      data: Array<{ question: string }>;
    };
    expect(data.map((row) => row.question)).toEqual([spare.question]);
  });

  it('is idempotent across re-runs', async () => {
    mock.triviaQuestion.findMany.mockResolvedValueOnce(stored(0)).mockResolvedValueOnce(stored(1));
    mock.triviaQuestion.createMany.mockResolvedValue({ count: 1 });
    const llm = client({ questions: [question()] });
    await generateTriviaForCard({ card, perCard: 1, client: llm, retry: noSleep });
    const second = await generateTriviaForCard({ card, perCard: 1, client: llm, retry: noSleep });
    expect(second.status).toBe('skipped');
    expect(llm.generate).toHaveBeenCalledTimes(1);
    expect(mock.triviaQuestion.createMany).toHaveBeenCalledTimes(1);
  });

  it('does not write anything on a dry run', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue(stored(0));
    const llm = client({ questions: [question()] });
    const outcome = await generateTriviaForCard({
      card,
      perCard: 1,
      client: llm,
      dryRun: true,
      retry: noSleep,
    });
    expect(outcome).toEqual({ status: 'generated', inserted: 1, rejected: [] });
    expect(mock.triviaQuestion.createMany).not.toHaveBeenCalled();
  });

  it('reports invalid model output as an error and writes nothing', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue(stored(0));
    const llm = client({ questions: [question({ correctIndex: 7 })] });
    const outcome = await generateTriviaForCard({ card, perCard: 1, client: llm, retry: noSleep });
    expect(outcome).toMatchObject({ status: 'error', invalidOutput: true });
    expect(mock.triviaQuestion.createMany).not.toHaveBeenCalled();
  });

  it('retries LLM failures, then reports an error without throwing', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue(stored(0));
    const llm = { generate: vi.fn().mockRejectedValue(new Error('overloaded')), check: vi.fn() };
    const outcome = await generateTriviaForCard({
      card,
      perCard: 1,
      client: llm,
      retry: { attempts: 3, ...noSleep },
    });
    expect(outcome).toEqual({ status: 'error', error: 'overloaded' });
    expect(llm.generate).toHaveBeenCalledTimes(3);
    expect(mock.triviaQuestion.createMany).not.toHaveBeenCalled();
  });

  it('reports a database write failure as an error', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue(stored(0));
    mock.triviaQuestion.createMany.mockRejectedValue(new Error('connection reset'));
    const outcome = await generateTriviaForCard({
      card,
      perCard: 1,
      client: client({ questions: [question()] }),
      retry: noSleep,
    });
    expect(outcome).toEqual({ status: 'error', error: 'connection reset' });
  });
});

describe('loadTriviaQuizzes', () => {
  const row = (id: string, cardId: string, correctIndex = 1) => ({
    id,
    cardId,
    ...question({ correctIndex }),
    difficulty: 'MEDIUM' as const,
  });

  it('groups by card in one query, caps per card, and uses the battle shape', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue([
      row('1', 'card-1'),
      row('2', 'card-1'),
      row('3', 'card-1'),
      row('4', 'card-2', 3),
    ]);
    const result = await loadTriviaQuizzes(['card-1', 'card-2', 'card-1', 'card-3'], 2, () => 0);
    expect(mock.triviaQuestion.findMany).toHaveBeenCalledOnce();
    expect(mock.triviaQuestion.findMany).toHaveBeenCalledWith({
      where: { cardId: { in: ['card-1', 'card-2', 'card-3'] } },
    });
    expect(result.get('card-1')).toHaveLength(2);
    expect(result.has('card-3')).toBe(false);
    // random() = 0 rotates [A, B, C, D] to [B, C, D, A]; the answer follows.
    expect(result.get('card-2')).toEqual([
      {
        id: 'trivia-4',
        prompt: question().question,
        options: ['Andes', 'Alps', 'Rockies', 'Himalayas'],
        answerIndex: 2,
        explanation: question().explanation,
      },
    ]);
  });

  it('serves options in a fresh order that keeps the answer correct', () => {
    const record = {
      id: 'q',
      cardId: 'card-1',
      question: 'Which range?',
      options: ['Himalayas', 'Andes', 'Alps', 'Rockies'] as [string, string, string, string],
      correctIndex: 1 as const,
      explanation: 'Because the article says so.',
      difficulty: 'MEDIUM' as const,
    };
    const positions = new Set<number>();
    for (const seed of [0, 0.3, 0.6, 0.99]) {
      const served = toBattleQuestion(record, () => seed);
      expect([...served.options].sort()).toEqual([...record.options].sort());
      expect(served.options[served.answerIndex]).toBe('Andes');
      positions.add(served.answerIndex);
    }
    expect(positions.size).toBeGreaterThan(1);
  });

  it('skips the query for no cards or a zero count', async () => {
    await expect(loadTriviaQuizzes([], 3)).resolves.toEqual(new Map());
    await expect(loadTriviaQuizzes(['card-1'], 0)).resolves.toEqual(new Map());
    expect(mock.triviaQuestion.findMany).not.toHaveBeenCalled();
  });

  it('returns an empty map instead of throwing when the read fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mock.triviaQuestion.findMany.mockRejectedValue(new Error('relation does not exist'));
    await expect(loadTriviaQuizzes(['card-1'], 3)).resolves.toEqual(new Map());
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('replayable pools', () => {
  const row = (id: string, difficulty: 'EASY' | 'MEDIUM' | 'HARD' = 'MEDIUM') => ({
    id,
    difficulty,
  });

  it('asks questions the player has not seen before ones they have', () => {
    const pool = ['1', '2', '3', '4', '5'].map((id) => row(id));
    const seenAt = new Map([
      ['1', 300],
      ['2', 100],
      ['3', 200],
    ]);
    const picked = pickTrivia(pool, 3, seenAt, () => 0.5);
    expect(
      picked
        .map((q) => q.id)
        .slice(0, 2)
        .sort(),
    ).toEqual(['4', '5']);
    // After the unseen ones, the question seen longest ago comes back first.
    expect(picked.map((q) => q.id)).toContain('2');
  });

  it('orders a turn from easiest to hardest', () => {
    const pool = [row('h', 'HARD'), row('e', 'EASY'), row('m', 'MEDIUM')];
    expect(pickTrivia(pool, 3, new Map(), () => 0.5).map((q) => q.id)).toEqual(['e', 'm', 'h']);
  });

  it('gives different picks over repeated plays of the same card', () => {
    const pool = Array.from({ length: 16 }, (_, i) => row(String(i)));
    const seenAt = new Map<string, number>();
    const asked: string[] = [];
    for (let play = 0; play < 4; play += 1) {
      for (const q of pickTrivia(pool, 4, seenAt)) {
        asked.push(q.id);
        seenAt.set(q.id, play);
      }
    }
    // Four plays of an Ultra Rare's pool never repeat a question.
    expect(new Set(asked).size).toBe(16);
  });

  it('reads the pool and the viewer history in parallel, with a count per card', async () => {
    const stored = (id: string, cardId: string) => ({
      id,
      cardId,
      ...question({ question: `Question ${id}?` }),
      difficulty: 'MEDIUM' as const,
    });
    mock.triviaQuestion.findMany.mockResolvedValue([
      stored('1', 'legend'),
      stored('2', 'legend'),
      stored('3', 'common'),
      stored('4', 'common'),
    ]);
    mock.triviaSeen.findMany.mockResolvedValue([{ questionId: '3', seenAt: new Date(1) }]);
    const result = await loadTriviaQuizzes(
      ['legend', 'common'],
      (cardId) => (cardId === 'legend' ? 2 : 1),
      () => 0.5,
      'viewer',
    );
    expect(mock.triviaSeen.findMany).toHaveBeenCalledWith({
      where: { userId: 'viewer', cardId: { in: ['legend', 'common'] } },
      select: { questionId: true, seenAt: true },
    });
    expect(result.get('legend')).toHaveLength(2);
    expect(result.get('common')!.map((q) => q.id)).toEqual(['trivia-4']);
  });

  it('skips the history read without a viewer and survives a failed one', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue([]);
    await loadTriviaQuizzes(['card-1'], 1);
    expect(mock.triviaSeen.findMany).not.toHaveBeenCalled();

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mock.triviaQuestion.findMany.mockResolvedValue([
      { id: '1', cardId: 'card-1', ...question(), difficulty: 'EASY' as const },
    ]);
    mock.triviaSeen.findMany.mockRejectedValue(new Error('relation does not exist'));
    const result = await loadTriviaQuizzes(['card-1'], 1, Math.random, 'viewer');
    expect(result.get('card-1')).toHaveLength(1);
    log.mockRestore();
  });

  it('records only cached trivia as seen, in one statement, without throwing', async () => {
    await markTriviaSeen('viewer', [{ id: 'trivia-a' }, { id: 'title-word' }, { id: 'trivia-b' }]);
    expect(mock.$executeRaw).toHaveBeenCalledOnce();
    const values = mock.$executeRaw.mock.calls[0]!.slice(1);
    expect(values).toEqual(['viewer', ['a', 'b']]);

    mock.$executeRaw.mockClear();
    await markTriviaSeen('viewer', [{ id: 'title-word' }]);
    await markTriviaSeen(null, [{ id: 'trivia-a' }]);
    expect(mock.$executeRaw).not.toHaveBeenCalled();

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mock.$executeRaw.mockRejectedValue(new Error('down'));
    await expect(markTriviaSeen('viewer', [{ id: 'trivia-a' }])).resolves.toBeUndefined();
    log.mockRestore();
  });

  it('sizes a pool by rarity, capped by the source text, never below one turn', () => {
    expect(triviaPoolTarget(20, 5, 20_000)).toBe(20);
    expect(triviaPoolTarget(20, 5, 3_000)).toBe(10);
    expect(triviaPoolTarget(20, 5, 400)).toBe(5);
    expect(triviaPoolTarget(5, 1, 200)).toBe(1);
  });

  it('uses the whole article, capped, and the card text only without one', () => {
    expect(triviaSource(card).startsWith("Mount Everest is Earth's highest")).toBe(true);
    const long = `Lead.\n\n== History ==\n${'x '.repeat(20_000)}`;
    expect(triviaSource({ ...card, article: long }).length).toBeLessThanOrEqual(
      MAX_TRIVIA_SOURCE_CHARS,
    );
    // Most articles are only an opening: they get questions too.
    expect(triviaSource({ ...card, article: card.extract })).toBe(card.extract);
    expect(triviaSource({ ...card, article: undefined })).toBe(card.extract);
    expect(triviaSource({ ...card, article: 'A stub.' })).toBe('');
  });

  it('cuts a long article evenly across its sections instead of keeping only the start', () => {
    const sentences = (word: string, count: number) =>
      Array.from({ length: count }, (_, i) => `${word} fact ${i}.`).join(' ');
    const sections = ['Early life', 'Career', 'War work', 'Later life', 'Legacy'];
    const article = [
      'Lead paragraph.',
      ...sections.map((name) => `== ${name} ==\n${sentences(name, 1_500)}`),
      '== Honours ==\nA short section that fits whole, kept as it is in the source.',
    ].join('\n\n');
    const source = triviaSource({ ...card, article });
    expect(source.length).toBeLessThanOrEqual(MAX_TRIVIA_SOURCE_CHARS);
    expect(source.length).toBeGreaterThan(MAX_TRIVIA_SOURCE_CHARS * 0.9);
    for (const name of sections) {
      const share = source.split(`== ${name} ==`)[1]?.split('\n==')[0] ?? '';
      expect(share.length).toBeGreaterThan(MAX_TRIVIA_SOURCE_CHARS / 7);
      // Cut on a sentence, never mid-word.
      expect(share.trim().endsWith('.')).toBe(true);
    }
    expect(source).toContain('A short section that fits whole');
  });

  it('spreads a long section across its subsections', () => {
    const filler = (word: string) => `${word} detail. `.repeat(2_500);
    const article = [
      'Lead.',
      `== Career ==\n${filler('Intro')}`,
      `=== Bletchley Park ===\n${filler('Codes')}`,
      `=== Manchester ===\n${filler('Computers')}`,
    ].join('\n');
    const source = triviaSource({ ...card, article });
    expect(source.length).toBeLessThanOrEqual(MAX_TRIVIA_SOURCE_CHARS);
    expect(source).toContain('=== Bletchley Park ===');
    expect(source).toContain('=== Manchester ===');
    expect(source).toContain('Computers detail.');
  });

  it('flags stand-ins for the subject in a question or its explanation', () => {
    const plain = { question: 'Where did Turing break codes?', explanation: 'At Bletchley Park.' };
    expect(stiffWordingReason(plain)).toBeNull();
    expect(
      stiffWordingReason({ ...plain, question: "Where did the subject's team break codes?" }),
    ).toBe('stiff wording in the question');
    expect(stiffWordingReason({ ...plain, question: 'Where did this person break codes?' })).toBe(
      'stiff wording in the question',
    );
    expect(
      stiffWordingReason({ ...plain, explanation: 'According to the article, it was Hut 8.' }),
    ).toBe('stiff wording in the explanation');
    // Ordinary uses of the same words are fine.
    expect(
      stiffWordingReason({ ...plain, question: 'Turing was the subject of which 2014 film?' }),
    ).toBeNull();
    expect(
      stiffWordingReason({ ...plain, explanation: 'The passage of the act came in 2013.' }),
    ).toBeNull();
  });

  it('drops a generated question with stiff wording', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue([]);
    const client = fakeClient({
      questions: [question({ question: 'In which range does the subject sit?' })],
    });
    const outcome = await generateTriviaForCard({ card, perCard: 1, client, dryRun: true });
    expect(outcome).toEqual({
      status: 'generated',
      inserted: 0,
      rejected: ['stiff wording in the question: In which range does the subject sit?'],
    });
  });

  it('asks for questions spread across sections, in natural wording', () => {
    const { system } = buildTriviaPrompt(card, 4);
    expect(system).toMatch(/no more than three questions in this\s+batch from any one section/);
    expect(system).toContain('"the subject"');
  });

  it('flags a question that repeats an answer or most of a question', () => {
    const existing = [question()];
    expect(
      duplicateQuestionReason(
        question({ question: 'Name the range Everest belongs to.' }),
        existing,
      ),
    ).toBe('repeats an existing answer');
    expect(
      duplicateQuestionReason(
        question({
          question: 'Which mountain range contains Mount Everest today?',
          options: ['Karakoram', 'Andes', 'Alps', 'Rockies'],
        }),
        existing,
      ),
    ).toBe('repeats an existing question');
    expect(
      duplicateQuestionReason(
        question({
          question: 'Which country shares the summit with Nepal?',
          options: ['China', 'India', 'Bhutan', 'Pakistan'],
          explanation: 'The border between Nepal and China runs across the summit.',
        }),
        existing,
      ),
    ).toBeNull();
  });

  it('flags two questions about the same story, where one gives the other away', () => {
    const school = question({
      question: 'Which school did Turing start at in 1926?',
      options: ['Sherborne School', 'Eton College', 'Harrow School', 'Rugby School'],
      explanation: 'He cycled 60 miles from Southampton to get there during the General Strike.',
    });
    const ride = question({
      question: 'From which city did Turing cycle to school during the 1926 General Strike?',
      options: ['Southampton', 'Portsmouth', 'Bristol', 'Exeter'],
      explanation: 'He rode about 60 miles, stopping overnight at an inn.',
    });
    expect(duplicateQuestionReason(ride, [school])).toBe(
      'another question already gives this answer away',
    );
    expect(duplicateQuestionReason(school, [ride])).toBe("gives away another question's answer");
  });

  it('tells the model what was already asked, with the answers', () => {
    const { user } = buildTriviaPrompt(card, 2, ['Which range? (answer: Himalayas)']);
    expect(user).toContain('do not mention these answers');
    expect(user).toContain('- Which range? (answer: Himalayas)');
  });

  it('generates large pools in batches that know what is already asked', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue([]);
    mock.triviaQuestion.createMany.mockImplementation(async ({ data }: { data: unknown[] }) => ({
      count: data.length,
    }));
    const topics = 'glacier ridge valley summit river pass lake peak forest canyon delta'.split(
      ' ',
    );
    let made = 0;
    const writer = {
      generate: vi.fn(async (_prompt: unknown, count: number) => ({
        questions: Array.from({ length: count }, () => {
          const topic = topics[made]!;
          made += 1;
          return question({
            question: `What shaped the ${topic} and its ${topic}side?`,
            options: [`${topic} one`, `${topic} two`, `${topic} three`, `${topic} four`],
          });
        }),
      })),
    };
    const llm = { ...writer, check: agreeing(writer.generate) };
    const outcome = await generateTriviaForCard({
      card,
      perCard: TRIVIA_BATCH_SIZE + 3,
      client: llm,
      retry: noSleep,
    });
    expect(outcome).toEqual({ status: 'generated', inserted: TRIVIA_BATCH_SIZE + 3, rejected: [] });
    expect(llm.generate.mock.calls.map(([, count]) => count)).toEqual([TRIVIA_BATCH_SIZE, 3]);
    const secondPrompt = llm.generate.mock.calls[1]![0] as { user: string };
    expect(secondPrompt.user).toContain('ALREADY ASKED');
    expect(secondPrompt.user).toContain('What shaped the glacier and its glacierside?');
  });
});

describe('the second reading of new questions', () => {
  const marked = { ...question({}), difficulty: 'EASY' as const };

  function reading(correct: (right: number) => number[]) {
    const writer = fakeClient({ questions: [marked] });
    return {
      generate: writer.generate,
      check: vi.fn(async (prompt: { user: string }) => {
        const agreed = await writer.check(prompt);
        return {
          answers: agreed.answers.map((a) => ({ ...a, correct: correct(a.correct[0]!) })),
        };
      }),
    };
  }

  it('does not tell the checker which option was marked, or why', () => {
    const { user } = buildTriviaCheckPrompt(card, [marked], () => 0);
    for (const option of marked.options) expect(user).toContain(option);
    expect(user).not.toContain(marked.explanation);
  });

  it.each([
    ['another option', (right: number) => [(right + 1) % 4]],
    ['two options', (right: number) => [right, (right + 1) % 4]],
    ['no option', () => []],
  ])('drops a question when it finds %s', async (_name, correct) => {
    mock.triviaQuestion.findMany.mockResolvedValue([]);
    const outcome = await generateTriviaForCard({ card, perCard: 1, client: reading(correct) });
    expect(outcome).toEqual({
      status: 'generated',
      inserted: 0,
      rejected: [`failed the answer check: ${marked.question}`],
    });
    expect(mock.triviaQuestion.createMany).not.toHaveBeenCalled();
  });

  it.each([
    [1, 1],
    [2, 0],
  ])('keeps a question with %i giveaway(s): %i saved', async (count, saved) => {
    mock.triviaQuestion.findMany.mockResolvedValue([]);
    mock.triviaQuestion.createMany.mockImplementation(async ({ data }) => ({ count: data.length }));
    const writer = fakeClient({ questions: [marked] });
    const check = vi.fn(async (prompt: { user: string }) => {
      const agreed = await writer.check(prompt);
      return {
        answers: agreed.answers.map((a) => ({
          ...a,
          giveaways: [0, 1, 2, 3].filter((n) => n !== a.correct[0]).slice(0, count),
        })),
      };
    });
    const client = { generate: writer.generate, check };
    const outcome = await generateTriviaForCard({ card, perCard: 1, client });
    expect(outcome).toMatchObject({ status: 'generated', inserted: saved });
  });

  it('saves nothing when the check cannot be read, without parking the card', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue([]);
    const llm = { ...fakeClient({ questions: [marked] }), check: vi.fn(async () => ({})) };
    const outcome = await generateTriviaForCard({ card, perCard: 1, client: llm, retry: noSleep });
    expect(outcome).toEqual({
      status: 'error',
      error: 'Answer check failed: The answer check returned an unreadable reply',
    });
    expect(mock.triviaQuestion.createMany).not.toHaveBeenCalled();
  });
});

describe('withTrivia', () => {
  const q = (id: string) => ({
    id,
    prompt: id,
    options: ['a', 'b', 'c', 'd'] as [string, string, string, string],
    answerIndex: 0 as const,
  });

  it('puts cached questions first and caps the total', () => {
    expect(withTrivia([q('t1')], [q('b1'), q('b2'), q('b3')], 3).map((x) => x.id)).toEqual([
      't1',
      'b1',
      'b2',
    ]);
    expect(withTrivia(undefined, [q('b1')], 3).map((x) => x.id)).toEqual(['b1']);
    expect(withTrivia([q('t1'), q('t2')], [q('b1')], 1).map((x) => x.id)).toEqual(['t1']);
  });
});

describe('getTriviaQuestions', () => {
  const rows = ['a', 'b', 'c', 'd', 'e'].map((id) => ({
    id,
    cardId: 'card-1',
    ...question(),
    difficulty: 'MEDIUM' as const,
  }));

  it('reads cached rows from the database only and returns at most `count`', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue(rows);
    const result = await getTriviaQuestions('card-1', 3, () => 0.5);
    expect(mock.triviaQuestion.findMany).toHaveBeenCalledWith({ where: { cardId: 'card-1' } });
    expect(result).toHaveLength(3);
    expect(new Set(result.map((q) => q.id)).size).toBe(3);
  });

  it('returns an empty list when the card has not been backfilled', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue([]);
    await expect(getTriviaQuestions('card-2', 3)).resolves.toEqual([]);
  });

  it('does not query for a zero count', async () => {
    await expect(getTriviaQuestions('card-1', 0)).resolves.toEqual([]);
    expect(mock.triviaQuestion.findMany).not.toHaveBeenCalled();
  });

  it('strips the answer key for clients and grades against it', async () => {
    mock.triviaQuestion.findMany.mockResolvedValue(rows.slice(0, 2));
    const result = await getTriviaQuestions('card-1', 2, () => 0);
    const visible = publicTriviaQuestion(result[0]!);
    expect(visible).not.toHaveProperty('correctIndex');
    expect(visible).not.toHaveProperty('cardId');
    expect(gradeTriviaAnswers(result, [0, 0])).toBe(2);
    expect(gradeTriviaAnswers(result, [1, 9])).toBe(0);
    expect(gradeTriviaAnswers(result, ['0', null])).toBe(0);
  });
});
