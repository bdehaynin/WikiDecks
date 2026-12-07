import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    triviaQuestion: {
      count: vi.fn(),
      createMany: vi.fn(),
      findMany: vi.fn(),
    },
  },
}));

import { prisma } from '@/lib/prisma';
import {
  buildTriviaPrompt,
  generateTriviaForCard,
  getTriviaQuestions,
  gradeTriviaAnswers,
  loadTriviaQuizzes,
  obviousQuestionReason,
  toBattleQuestion,
  withTrivia,
  publicTriviaQuestion,
  TriviaValidationError,
  validateTriviaGeneration,
  withRetries,
  type TriviaLLMClient,
  type TriviaSourceCard,
} from './trivia';

const mock = prisma as unknown as {
  triviaQuestion: {
    count: ReturnType<typeof vi.fn>;
    createMany: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
  };
};

const card: TriviaSourceCard = {
  id: 'card-1',
  displayTitle: 'Mount Everest',
  extract:
    "Mount Everest is Earth's highest mountain above sea level, located in the Mahalangur Himal sub-range of the Himalayas.",
  snippet: "Earth's highest mountain",
  categories: ['Mountains of Nepal', 'Seven Summits'],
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

beforeEach(() => {
  vi.clearAllMocks();
});

describe('validateTriviaGeneration', () => {
  it('accepts a well-formed response with the expected count', () => {
    const result = validateTriviaGeneration(
      { questions: [question(), question({ question: 'Where is Mount Everest located?' })] },
      2,
    );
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
    expect(() => validateTriviaGeneration({ questions: [bad] }, 1)).toThrow(TriviaValidationError);
  });

  it('rejects a non-object response', () => {
    expect(() => validateTriviaGeneration('not json', 1)).toThrow(TriviaValidationError);
    expect(() => validateTriviaGeneration(null, 1)).toThrow(TriviaValidationError);
  });

  it('rejects a response with the wrong number of questions', () => {
    expect(() => validateTriviaGeneration({ questions: [question()] }, 2)).toThrow(/Expected 2/);
    expect(() =>
      validateTriviaGeneration(
        { questions: [question(), question({ question: 'A second valid question?' })] },
        1,
      ),
    ).toThrow(/Expected 1/);
  });
});

describe('buildTriviaPrompt', () => {
  it('grounds the prompt in the card extract and asks for the exact count', () => {
    const prompt = buildTriviaPrompt(card, 3);
    expect(prompt.user).toContain(card.extract);
    expect(prompt.user).toContain('exactly 3');
    expect(prompt.user).toContain('Mountains of Nepal');
    expect(prompt.system).toMatch(/Never make the answer guessable from the card title/);
    expect(prompt.system).toMatch(/A person who knows the topic/);
  });

  it('falls back to the snippet when the extract is empty', () => {
    const prompt = buildTriviaPrompt({ ...card, extract: '' }, 1);
    expect(prompt.user).toContain(card.snippet);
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

describe('generateTriviaForCard quality rules', () => {
  function client(response: unknown): TriviaLLMClient & { generate: ReturnType<typeof vi.fn> } {
    return { generate: vi.fn(async () => response) };
  }

  it('skips cards with no article text without calling the LLM', async () => {
    const llm = client({ questions: [] });
    const outcome = await generateTriviaForCard({
      card: { ...card, extract: ' ', snippet: '' },
      perCard: 3,
      client: llm,
    });
    expect(outcome).toEqual({ status: 'no_source' });
    expect(llm.generate).not.toHaveBeenCalled();
    expect(mock.triviaQuestion.count).not.toHaveBeenCalled();
  });

  it('drops questions that give their answer away and stores the rest', async () => {
    mock.triviaQuestion.count.mockResolvedValue(0);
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
    mock.triviaQuestion.count.mockResolvedValue(0);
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
  function client(response: unknown): TriviaLLMClient & { generate: ReturnType<typeof vi.fn> } {
    return { generate: vi.fn(async () => response) };
  }

  it('skips cards that already have enough questions without calling the LLM', async () => {
    mock.triviaQuestion.count.mockResolvedValue(5);
    const llm = client({ questions: [] });
    const outcome = await generateTriviaForCard({ card, perCard: 5, client: llm });
    expect(outcome).toEqual({ status: 'skipped', existing: 5, target: 5 });
    expect(llm.generate).not.toHaveBeenCalled();
    expect(mock.triviaQuestion.createMany).not.toHaveBeenCalled();
  });

  it('only requests and stores the shortfall', async () => {
    mock.triviaQuestion.count.mockResolvedValue(3);
    mock.triviaQuestion.createMany.mockResolvedValue({ count: 2 });
    const llm = client({
      questions: [question(), question({ question: 'Which sub-range holds Mount Everest?' })],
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

  it('is idempotent across re-runs', async () => {
    mock.triviaQuestion.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    mock.triviaQuestion.createMany.mockResolvedValue({ count: 1 });
    const llm = client({ questions: [question()] });
    await generateTriviaForCard({ card, perCard: 1, client: llm, retry: noSleep });
    const second = await generateTriviaForCard({ card, perCard: 1, client: llm, retry: noSleep });
    expect(second.status).toBe('skipped');
    expect(llm.generate).toHaveBeenCalledTimes(1);
    expect(mock.triviaQuestion.createMany).toHaveBeenCalledTimes(1);
  });

  it('does not write anything on a dry run', async () => {
    mock.triviaQuestion.count.mockResolvedValue(0);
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
    mock.triviaQuestion.count.mockResolvedValue(0);
    const llm = client({ questions: [question({ correctIndex: 7 })] });
    const outcome = await generateTriviaForCard({ card, perCard: 1, client: llm, retry: noSleep });
    expect(outcome.status).toBe('error');
    expect(mock.triviaQuestion.createMany).not.toHaveBeenCalled();
  });

  it('retries LLM failures, then reports an error without throwing', async () => {
    mock.triviaQuestion.count.mockResolvedValue(0);
    const llm = { generate: vi.fn().mockRejectedValue(new Error('overloaded')) };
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
    mock.triviaQuestion.count.mockResolvedValue(0);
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
