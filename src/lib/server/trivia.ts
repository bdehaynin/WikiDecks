/**
 * lib/server/trivia.ts
 * ---------------------------------------------------------------------------
 * Pre-generated trivia questions, cached in Postgres (`TriviaQuestion`) so
 * live duels read from the database instead of calling an LLM on the fly.
 *
 * Two halves live in this file:
 *
 *   - **Generation** (`generateTriviaForCard`): called by
 *     `scripts/generate-trivia.ts`. Builds a grounding prompt from the
 *     card's own Wikipedia summary, asks an injected `TriviaLLMClient` for
 *     new questions, strictly validates the response, and upserts only the
 *     shortfall needed to reach the target count (idempotent re-runs).
 *   - **Reads** (`getTriviaQuestions`): called from duel code. Pulls the
 *     cached rows for a card and shuffles a subset - no network call, no
 *     LLM, nothing to retry.
 *
 * The LLM call itself is behind the `TriviaLLMClient` interface so this
 * module (and its tests) never import `@anthropic-ai/sdk` directly; the real
 * client lives in `createAnthropicTriviaClient` below and is wired up only
 * by the script.
 */

import 'server-only';
import { z } from 'zod';

import { prisma } from '@/lib/prisma';
import type { TriviaDifficulty } from '@/generated/prisma/client';
import type { BattleQuizQuestion } from '@/lib/battles';

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

/** Minimal card data a trivia question is grounded in. */
export interface TriviaSourceCard {
  id: string;
  displayTitle: string;
  /// Falls back to `snippet` when the full lead extract hasn't been
  /// backfilled yet (see `Card.extract` in the Prisma schema).
  extract: string;
  snippet: string;
  categories: readonly string[];
}

/** One validated question, as it is stored and read back. */
export interface TriviaQuestionRecord {
  id: string;
  cardId: string;
  question: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
  explanation: string;
  difficulty: TriviaDifficulty;
}

/** Trivia question as the client sees it: no answer key. */
export type PublicTriviaQuestion = Omit<TriviaQuestionRecord, 'correctIndex' | 'cardId'>;

export function publicTriviaQuestion(question: TriviaQuestionRecord): PublicTriviaQuestion {
  const { correctIndex: _correctIndex, cardId: _cardId, ...rest } = question;
  return rest;
}

/** Grade submitted answers against the stored key (out-of-range = wrong). */
export function gradeTriviaAnswers(
  questions: readonly TriviaQuestionRecord[],
  answers: readonly unknown[],
): number {
  let correct = 0;
  for (let i = 0; i < questions.length; i += 1) {
    const question = questions[i];
    const answer = answers[i];
    if (
      question &&
      Number.isInteger(answer) &&
      (answer as number) >= 0 &&
      (answer as number) <= 3 &&
      answer === question.correctIndex
    ) {
      correct += 1;
    }
  }
  return correct;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const satisfies readonly TriviaDifficulty[];

/**
 * Shape the LLM must return. Kept intentionally strict: four distinct,
 * non-empty options, an in-range answer key, and a non-trivial explanation -
 * a model that can satisfy this has almost certainly read the source text
 * rather than padded with filler.
 */
export const triviaQuestionSchema = z
  .object({
    question: z.string().trim().min(10).max(300),
    options: z.array(z.string().trim().min(1).max(120)).length(4),
    correctIndex: z.number().int().min(0).max(3),
    explanation: z.string().trim().min(10).max(500),
    difficulty: z.enum(DIFFICULTIES),
  })
  .refine(
    (question) =>
      new Set(question.options.map((option) => option.toLowerCase())).size ===
      question.options.length,
    { message: 'options must be four distinct strings' },
  );

export const triviaGenerationResponseSchema = z.object({
  questions: z.array(triviaQuestionSchema),
});

export type ValidatedTriviaQuestion = z.infer<typeof triviaQuestionSchema>;

export class TriviaValidationError extends Error {
  constructor(
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'TriviaValidationError';
  }
}

/**
 * Parse and validate a raw LLM response, then enforce the count the caller
 * actually asked for - a model that returns too few (or pads with extras)
 * fails loudly instead of silently under/over-filling the cache.
 */
export function validateTriviaGeneration(
  raw: unknown,
  expectedCount: number,
): ValidatedTriviaQuestion[] {
  const parsed = triviaGenerationResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new TriviaValidationError(
      `Trivia generation response failed validation: ${parsed.error.message}`,
      parsed.error,
    );
  }
  if (parsed.data.questions.length !== expectedCount) {
    throw new TriviaValidationError(
      `Expected ${expectedCount} questions, got ${parsed.data.questions.length}`,
    );
  }
  return parsed.data.questions;
}

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

/** Tool name the Anthropic client is forced to call, for structured output. */
export const TRIVIA_TOOL_NAME = 'record_trivia_questions';

export interface TriviaPrompt {
  system: string;
  user: string;
}

/**
 * Builds the grounding prompt. The source text is the only thing the model
 * is allowed to draw facts from - distractors may be invented, but the
 * question, correct answer and explanation must all trace back to it.
 */
export function buildTriviaPrompt(card: TriviaSourceCard, count: number): TriviaPrompt {
  const source = card.extract.trim() || card.snippet.trim();
  const categories = card.categories.filter((category) => category.trim().length > 0);

  const system = [
    'You write multiple-choice trivia questions for a Wikipedia-based trading',
    'card game. Every question must be answerable from the SOURCE TEXT alone -',
    'never invent facts not stated or clearly implied there. Distractor options',
    'may be plausible-sounding inventions, but the correct answer and the',
    'explanation must both be grounded in the source text.',
  ].join(' ');

  const user = [
    `Card: "${card.displayTitle}"`,
    categories.length ? `Categories: ${categories.slice(0, 6).join(', ')}` : null,
    '',
    'SOURCE TEXT:',
    source || '(no summary available - ask only about the title itself)',
    '',
    `Write exactly ${count} distinct multiple-choice question(s) about this card.`,
    'Each question needs exactly 4 options (one correct, three wrong but',
    'plausible), a 0-based correctIndex, a one-to-two sentence explanation',
    'citing the source text, and a difficulty of EASY, MEDIUM or HARD. Avoid',
    'duplicate or near-duplicate questions.',
  ]
    .filter((line) => line !== null)
    .join('\n');

  return { system, user };
}

// ---------------------------------------------------------------------------
// LLM client seam
// ---------------------------------------------------------------------------

/**
 * Abstraction over whichever LLM call actually produces questions. Kept
 * separate from `@anthropic-ai/sdk` so this module - and anything that
 * imports it - never pulls that dependency in just to read cached trivia.
 */
export interface TriviaLLMClient {
  generate(prompt: TriviaPrompt, count: number): Promise<unknown>;
}

/** Default generation model; override with `TRIVIA_GENERATION_MODEL`. */
export const DEFAULT_TRIVIA_MODEL = 'claude-sonnet-5-5';

/**
 * Real client, built lazily so importing this module never requires
 * `ANTHROPIC_API_KEY` or the SDK unless generation actually runs.
 */
export function createAnthropicTriviaClient(options?: {
  apiKey?: string;
  model?: string;
}): TriviaLLMClient {
  const apiKey = options?.apiKey ?? process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      'ANTHROPIC_API_KEY is not set. Copy .env.example to .env and add a key from https://console.anthropic.com/settings/keys.',
    );
  }
  const model = options?.model ?? process.env.TRIVIA_GENERATION_MODEL ?? DEFAULT_TRIVIA_MODEL;

  return {
    async generate(prompt, count) {
      // Imported lazily: keeps the SDK out of every module that merely reads
      // cached trivia (see the module doc comment above).
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      const client = new Anthropic({ apiKey });
      const response = await client.messages.create({
        model,
        max_tokens: 4096,
        system: prompt.system,
        messages: [{ role: 'user', content: prompt.user }],
        tool_choice: { type: 'tool', name: TRIVIA_TOOL_NAME },
        tools: [
          {
            name: TRIVIA_TOOL_NAME,
            description: 'Record the generated trivia questions.',
            input_schema: {
              type: 'object',
              properties: {
                questions: {
                  type: 'array',
                  minItems: count,
                  maxItems: count,
                  items: {
                    type: 'object',
                    properties: {
                      question: { type: 'string' },
                      options: {
                        type: 'array',
                        items: { type: 'string' },
                        minItems: 4,
                        maxItems: 4,
                      },
                      correctIndex: { type: 'integer', minimum: 0, maximum: 3 },
                      explanation: { type: 'string' },
                      difficulty: { type: 'string', enum: [...DIFFICULTIES] },
                    },
                    required: ['question', 'options', 'correctIndex', 'explanation', 'difficulty'],
                  },
                },
              },
              required: ['questions'],
            },
          },
        ],
      });

      const toolUse = response.content.find(
        (block): block is typeof block & { type: 'tool_use'; input: unknown } =>
          block.type === 'tool_use' && block.name === TRIVIA_TOOL_NAME,
      );
      if (!toolUse) {
        throw new TriviaValidationError('Model response did not include a tool_use block');
      }
      return toolUse.input;
    },
  };
}

// ---------------------------------------------------------------------------
// Retry
// ---------------------------------------------------------------------------

export interface RetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Exponential backoff with full jitter; retries any thrown error. */
export async function withRetries<T>(fn: () => Promise<T>, options?: RetryOptions): Promise<T> {
  const attempts = Math.max(1, options?.attempts ?? 3);
  const baseDelayMs = options?.baseDelayMs ?? 1000;
  const sleep =
    options?.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));

  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt === attempts - 1) break;
      const delay = baseDelayMs * 2 ** attempt * (0.5 + Math.random() * 0.5);
      await sleep(delay);
    }
  }
  throw lastError;
}

// ---------------------------------------------------------------------------
// Generation (writes)
// ---------------------------------------------------------------------------

export type TriviaGenerationOutcome =
  | { status: 'skipped'; existing: number; target: number }
  | { status: 'generated'; inserted: number }
  | { status: 'error'; error: string };

/**
 * Tops a card's cached trivia up to `perCard` questions. Idempotent: cards
 * that already have enough are skipped without calling the LLM, and a
 * partial existing set only asks for the shortfall rather than regenerating
 * everything.
 */
export async function generateTriviaForCard(options: {
  card: TriviaSourceCard;
  perCard: number;
  client: TriviaLLMClient;
  dryRun?: boolean;
  retry?: RetryOptions;
}): Promise<TriviaGenerationOutcome> {
  const { card, perCard, client, dryRun = false, retry } = options;
  const target = Math.max(0, Math.floor(perCard));
  if (target === 0) return { status: 'skipped', existing: 0, target: 0 };

  const existing = await prisma.triviaQuestion.count({ where: { cardId: card.id } });
  const shortfall = target - existing;
  if (shortfall <= 0) return { status: 'skipped', existing, target };

  try {
    const prompt = buildTriviaPrompt(card, shortfall);
    const raw = await withRetries(() => client.generate(prompt, shortfall), retry);
    const questions = validateTriviaGeneration(raw, shortfall);

    if (dryRun) return { status: 'generated', inserted: questions.length };

    const result = await prisma.triviaQuestion.createMany({
      data: questions.map((question) => ({
        cardId: card.id,
        question: question.question,
        options: question.options,
        correctIndex: question.correctIndex,
        explanation: question.explanation,
        difficulty: question.difficulty,
      })),
    });
    return { status: 'generated', inserted: result.count };
  } catch (error) {
    return { status: 'error', error: error instanceof Error ? error.message : String(error) };
  }
}

// ---------------------------------------------------------------------------
// Reads (duels)
// ---------------------------------------------------------------------------

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const left = copy[i];
    const right = copy[j];
    if (left !== undefined && right !== undefined) {
      copy[i] = right;
      copy[j] = left;
    }
  }
  return copy;
}

function toRecord(row: {
  id: string;
  cardId: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  difficulty: TriviaDifficulty;
}): TriviaQuestionRecord {
  const [a, b, c, d] = row.options;
  return {
    id: row.id,
    cardId: row.cardId,
    question: row.question,
    options: [a ?? '', b ?? '', c ?? '', d ?? ''],
    correctIndex: (row.correctIndex >= 0 && row.correctIndex <= 3 ? row.correctIndex : 0) as
      0 | 1 | 2 | 3,
    explanation: row.explanation,
    difficulty: row.difficulty,
  };
}

/**
 * Reads up to `count` pre-generated questions for a card, in random order.
 * No network call and no LLM - this is the only thing live duels should
 * call. Returns fewer than `count` (or none) when the cache hasn't been
 * backfilled for this card yet; callers should fall back to the existing
 * algorithmic quiz (`generateBattleQuiz` in `lib/battles.ts`) in that case.
 */
export async function getTriviaQuestions(
  cardId: string,
  count: number,
  random: () => number = Math.random,
): Promise<TriviaQuestionRecord[]> {
  const take = Math.max(0, Math.floor(count));
  if (take === 0) return [];

  const rows = await prisma.triviaQuestion.findMany({ where: { cardId } });
  if (!rows.length) return [];

  return shuffle(rows, random).slice(0, take).map(toRecord);
}

/** A cached trivia question in the shape every 4-option battle engine stores. */
export function toBattleQuestion(record: TriviaQuestionRecord): BattleQuizQuestion {
  return {
    id: `trivia-${record.id}`,
    prompt: record.question,
    options: record.options,
    answerIndex: record.correctIndex,
  };
}

/**
 * Up to `perCard` cached questions per card, shuffled, in one query. Reads
 * outside any caller transaction on purpose: a failed read (e.g. a database
 * not yet migrated) is logged and returns an empty map, so matches fall back
 * to their built quizzes instead of aborting the caller's transaction.
 */
export async function loadTriviaQuizzes(
  cardIds: readonly string[],
  perCard: number,
  random: () => number = Math.random,
): Promise<Map<string, BattleQuizQuestion[]>> {
  const ids = [...new Set(cardIds)];
  const take = Math.max(0, Math.floor(perCard));
  const quizzes = new Map<string, BattleQuizQuestion[]>();
  if (!ids.length || take === 0) return quizzes;

  let rows: Awaited<ReturnType<typeof prisma.triviaQuestion.findMany>>;
  try {
    rows = await prisma.triviaQuestion.findMany({ where: { cardId: { in: ids } } });
  } catch (error) {
    console.error('[trivia] cached question read failed; using built quizzes:', error);
    return quizzes;
  }

  const byCard = new Map<string, typeof rows>();
  for (const row of rows) byCard.set(row.cardId, [...(byCard.get(row.cardId) ?? []), row]);
  for (const [cardId, cardRows] of byCard) {
    quizzes.set(
      cardId,
      shuffle(cardRows, random).slice(0, take).map(toRecord).map(toBattleQuestion),
    );
  }
  return quizzes;
}

/** Cached trivia first, then built questions, capped at `count`. */
export function withTrivia(
  trivia: readonly BattleQuizQuestion[] | undefined,
  built: readonly BattleQuizQuestion[],
  count: number,
): BattleQuizQuestion[] {
  return [...(trivia ?? []), ...built].slice(0, Math.max(0, Math.floor(count)));
}
