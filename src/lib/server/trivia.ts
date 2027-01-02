/**
 * lib/server/trivia.ts
 * ---------------------------------------------------------------------------
 * Trivia questions written by a model and kept in Postgres (`TriviaQuestion`).
 * `trivia-on-demand.ts` has new ones written as a battle starts.
 *
 * Two halves live in this file:
 *
 *   - **Generation** (`generateTriviaForCard`): called by
 *     `trivia-on-demand.ts` and `scripts/generate-trivia.ts`. Builds a grounding prompt from the
 *     card's Wikipedia article, asks an injected `TriviaLLMClient` for new
 *     questions in batches, strictly validates them, drops obvious,
 *     repeated and too specific ones (exact dates and figures), and stores only the shortfall needed to reach the
 *     card's pool size (idempotent re-runs). Pools grow with rarity
 *     (`TRIVIA_POOL_PER_RARITY`) so a card plays differently each time.
 *   - **Reads** (`loadTriviaQuizzes`): called from battle code. One round trip
 *     reads a deck's pools and the answering player's history
 *     (`TriviaSeen`); `pickTrivia` serves unseen questions first, easiest
 *     to hardest, and `markTriviaSeen` records them. No network call to
 *     Wikipedia or an LLM, nothing to retry.
 *
 * The LLM call itself is behind the `TriviaLLMClient` interface so this
 * module (and its tests) never import `@anthropic-ai/sdk` directly; the real
 * client lives in `createAnthropicTriviaClient` below and is wired up only
 * by the script.
 */

import 'server-only';
import { z } from 'zod';

import { isTopicalCategory } from '@/lib/categories/popular';
import { prisma } from '@/lib/prisma';
import type { Prisma, TriviaDifficulty } from '@/generated/prisma/client';
import type { BattleQuizQuestion } from '@/lib/battles';

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

/** Minimal card data a trivia question is grounded in. */
export interface TriviaSourceCard {
  id: string;
  displayTitle: string;
  /// The card's own text (lead extract, else `snippet`): the source when the
  /// article cannot be fetched. Battles never show it, so it may be asked about.
  extract: string;
  snippet: string;
  categories: readonly string[];
  /// Full article plain text, fetched by the generator only; never stored.
  article?: string;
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
 * Swaps the em dash (U+2014) for a plain hyphen: the owner's rule is that
 * text we write never uses it, and trivia is written by a model, not quoted
 * from Wikipedia.
 */
export function withoutEmDash(text: string): string {
  return text.replace(/\s*\u2014\s*/g, ' - ');
}

/**
 * Shape the LLM must return. Kept intentionally strict: four distinct,
 * non-empty options, an in-range answer key, and a non-trivial explanation -
 * a model that can satisfy this has almost certainly read the source text
 * rather than padded with filler.
 */
export const triviaQuestionSchema = z
  .object({
    question: z.string().trim().min(10).max(300).transform(withoutEmDash),
    options: z.array(z.string().trim().min(1).max(120).transform(withoutEmDash)).length(4),
    correctIndex: z.number().int().min(0).max(3),
    explanation: z.string().trim().min(10).max(500).transform(withoutEmDash),
    difficulty: z.enum(DIFFICULTIES),
  })
  .refine(
    (question) =>
      new Set(question.options.map((option) => option.toLowerCase())).size ===
      question.options.length,
    { message: 'options must be four distinct strings' },
  );

export const triviaGenerationResponseSchema = z.object({
  /** Read one by one afterwards: one bad question must not lose the others. */
  questions: z.array(z.unknown()),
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
 * Parse a raw LLM response and keep the questions in it that are well formed.
 *
 * A model sometimes sends three questions when two were asked, or one good one beside a broken
 * one. Those replies are already paid for, so their good questions are kept: throwing the whole
 * reply away left the card without questions of its own for a day. Too few is no harm either, the
 * next run asks for the missing ones. Only a reply with nothing usable in it fails.
 */
export function validateTriviaGeneration(raw: unknown): ValidatedTriviaQuestion[] {
  const parsed = triviaGenerationResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new TriviaValidationError(
      `Trivia generation response failed validation: ${parsed.error.message}`,
      parsed.error,
    );
  }
  const usable: ValidatedTriviaQuestion[] = [];
  let firstError: z.ZodError | undefined;
  for (const candidate of parsed.data.questions) {
    const question = triviaQuestionSchema.safeParse(candidate);
    if (question.success) usable.push(question.data);
    else firstError ??= question.error;
  }
  if (!usable.length) {
    throw new TriviaValidationError(
      `Trivia generation response held no usable question: ${firstError?.message ?? 'it was empty'}`,
      firstError,
    );
  }
  return usable;
}

const TITLE_STOPWORDS = new Set([
  'and',
  'the',
  'for',
  'from',
  'with',
  'del',
  'des',
  'der',
  'die',
  'las',
  'los',
  'von',
]);

function normalize(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function significantWords(text: string): string[] {
  return normalize(text)
    .split(' ')
    .filter((word) => word.length >= 3 && !TITLE_STOPWORDS.has(word));
}

function containsPhrase(haystack: string, needle: string): boolean {
  return needle.length > 0 && ` ${haystack} `.includes(` ${needle} `);
}

/** Hard limits; the prompt asks for well under them. */
export const MAX_QUESTION_WORDS = 32;
export const MAX_OPTION_WORDS = 10;
const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/**
 * Why a question would be answerable without knowing the topic, or null.
 * Players see the card title, so a correct answer that repeats a title word
 * gives itself away, as does a question whose wording contains the answer,
 * or wrong options that are filler, a different type, or a different length.
 */
export function obviousQuestionReason(
  question: Pick<ValidatedTriviaQuestion, 'question' | 'options' | 'correctIndex'>,
  title: string,
): string | null {
  const answer = normalize(question.options[question.correctIndex] ?? '');
  if (!answer) return null;
  const titleWords = new Set(significantWords(title));
  if (
    containsPhrase(normalize(title), answer) ||
    significantWords(answer).some((word) => titleWords.has(word))
  ) {
    return 'answer appears in the card title';
  }
  // Written once and asked for years: the answer must not change meanwhile.
  if (/\b(?:current(?:ly)?|how old|as of|so far|to date|nowadays)\b/i.test(question.question)) {
    return 'answer changes with time';
  }
  if (containsPhrase(normalize(question.question), answer)) {
    return 'answer appears in the question';
  }
  // Duels give 20 seconds per question: it and its options must read fast.
  if (wordCount(question.question) > MAX_QUESTION_WORDS)
    return 'question is too long to read in time';
  if (question.options.some((option) => wordCount(option) > MAX_OPTION_WORDS)) {
    return 'an option is too long to read in time';
  }
  const optionsReason = obviousOptionsReason(question);
  if (optionsReason) return optionsReason;
  // "What did Alan Turing propose?" with "The Turing test" as the only option naming him.
  const asked = new Set(significantWords(question.question));
  const elsewhere = new Set(
    question.options.flatMap((option, index) =>
      index === question.correctIndex ? [] : significantWords(option),
    ),
  );
  if (
    significantWords(answer).some(
      (word) => word.length >= 5 && asked.has(word) && !elsewhere.has(word),
    )
  ) {
    return 'only the answer repeats a word of the question';
  }
  return null;
}

const MONTHS =
  'january|february|march|april|may|june|july|august|september|october|november|december';
const NUMBER_WORD =
  'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|' +
  'sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|' +
  'hundred|thousand|million|billion';
/** Questions that can only be answered with a date or a figure. */
const ASKS_FOR_FIGURE =
  /\bhow (?:many|much|long|old|far|tall|big|large|heavy|fast|deep|high|often)\b|\b(?:what|which) (?:exact |specific |calendar )?(?:year|date|day|month|percentage|percent|number|score|distance|price|amount|age)\b(?! long\b)|\bwhen (?:exactly|did|was|were)\b/;
/** "1911", "12 March 1911", "about 55 percent", "sixteen days"; not "1920s" or "19th century". */
const FIGURE_ANSWER = new RegExp(
  `^(?:(?:c|ca|about|around|over|under|nearly|approximately) )?(?:\\d[\\d ]*|(?:(?:${NUMBER_WORD}) ?)+)` +
    '(?: (?:percent|per cent|years?|months?|weeks?|days?|hours?|minutes?|seconds?|km|kilometres?|' +
    'kilometers?|miles?|metres?|meters?|feet|kg|tons?|tonnes?|people|times|dollars|euros|pounds|' +
    'million|billion|thousand|ad|bc|bce|ce))*$',
);
const DATE_ANSWER = new RegExp(
  `^(?:\\d{1,2}(?:st|nd|rd|th)? )?(?:${MONTHS})(?: \\d{1,2}(?:st|nd|rd|th)?)?(?: \\d{3,4})?$`,
);

/**
 * Why a question is a memory test rather than a quiz, or null. Owner's rules
 * (2026-12-24): a real question, never a sentence with a word missing, and
 * never an exact date or figure nobody could know.
 */
export function tooSpecificReason(
  question: Pick<ValidatedTriviaQuestion, 'question' | 'options' | 'correctIndex'>,
): string | null {
  if (/_{2,}|\.{3,}\s*\?|\bfill in\b|\bcomplete (?:the|this)\b/i.test(question.question)) {
    return 'fill in the blank';
  }
  if (!question.question.includes('?')) return 'not a question';
  const answer = normalize(question.options[question.correctIndex] ?? '');
  if (
    ASKS_FOR_FIGURE.test(normalize(question.question)) ||
    FIGURE_ANSWER.test(answer) ||
    DATE_ANSWER.test(answer)
  ) {
    return 'asks for an exact date or figure';
  }
  return null;
}

// Stand-ins for the subject that read like a form rather than a quiz host.
// Matched on normalize()d text, so apostrophes are spaces ("subject s").
// "the subject of a film" and "the passage of the act" are fine.
const STIFF_WORDING =
  /\bthis (subject|person|individual|figure|article|text|passage|entry)\b|\bthe (subject|article|passage)\b(?! of\b)|\baccording to (the|this) (article|text|passage|source|wikipedia)\b/;

/**
 * Why a question or its explanation reads stiffly, or null: it calls the
 * subject "the subject", "this person" and the like, or cites "the article"
 * instead of just stating the fact.
 */
export function stiffWordingReason(
  question: Pick<ValidatedTriviaQuestion, 'question' | 'explanation'>,
): string | null {
  if (STIFF_WORDING.test(normalize(question.question))) return 'stiff wording in the question';
  if (STIFF_WORDING.test(normalize(question.explanation))) {
    return 'stiff wording in the explanation';
  }
  return null;
}

const FILLER_OPTION =
  /^(all|none|both|neither) of (the )?(above|these|them)$|^(i don t know|not sure|n a|unknown|other|none)$/;
// Options are compared after normalize(), so punctuation is already spaces.
const NUMBER_OPTION = /^((c|ca|about|approx|approximately|around|over|under|nearly) )?\d/;
const YEAR_OPTION = /^\d{4}$/;

/** Why the wrong options make the correct one easy to spot, or null. */
function obviousOptionsReason(
  question: Pick<ValidatedTriviaQuestion, 'options' | 'correctIndex'>,
): string | null {
  const options = question.options.map((option) => normalize(option));
  const answer = options[question.correctIndex] ?? '';
  const wrong = options.filter((_, index) => index !== question.correctIndex);

  if (options.some((option) => FILLER_OPTION.test(option))) return 'filler option';

  const answerIsNumber = NUMBER_OPTION.test(answer);
  if (wrong.some((option) => NUMBER_OPTION.test(option) !== answerIsNumber)) {
    return 'options mix numbers and words';
  }
  if (YEAR_OPTION.test(answer)) {
    const year = Number(answer);
    if (wrong.some((option) => YEAR_OPTION.test(option) && Math.abs(Number(option) - year) > 150)) {
      return 'wrong years are too far from the answer';
    }
  }

  for (const [index, option] of options.entries()) {
    if (options.some((other, j) => j !== index && containsPhrase(other, option))) {
      return 'options overlap';
    }
  }

  const lengths = question.options.map((option) => option.trim().length + 6);
  if (Math.max(...lengths) / Math.min(...lengths) > 3) return 'options differ too much in length';
  const answerLength = lengths[question.correctIndex] ?? 0;
  const longestWrong = Math.max(...lengths.filter((_, index) => index !== question.correctIndex));
  if (answerLength > longestWrong * 1.6) return 'answer is much longer than the other options';

  // "Near the Marshall Islands" beside three vague options: the only one that names a place,
  // a person or a date is the one to pick, without knowing anything.
  const names = (option: string) =>
    option
      .trim()
      .split(/\s+/)
      .slice(1)
      .some((word) => /^[\p{Lu}\d]/u.test(word));
  const shown = question.options;
  if (
    names(shown[question.correctIndex] ?? '') &&
    shown.every((option, index) => index === question.correctIndex || !names(option))
  ) {
    return 'answer is the only option that names something';
  }

  return null;
}

/** A card's stored question, as far as the duplicate check needs it. */
export type ExistingTriviaQuestion = Pick<
  ValidatedTriviaQuestion,
  'question' | 'options' | 'correctIndex' | 'explanation'
>;

function wordSet(text: string): Set<string> {
  return new Set(significantWords(text));
}

/**
 * Why a new question repeats one the card already has, or null: the same
 * correct answer, a question sharing most of its words with another, or two
 * questions where one's wording or explanation names the other's answer.
 * That last case is usually two questions about the same story, and a player
 * who has seen one would be handed the answer to the other.
 */
export function duplicateQuestionReason(
  question: ExistingTriviaQuestion,
  existing: readonly ExistingTriviaQuestion[],
): string | null {
  const answer = normalize(question.options[question.correctIndex] ?? '');
  const words = wordSet(question.question);
  for (const other of existing) {
    if (answer && normalize(other.options[other.correctIndex] ?? '') === answer) {
      return 'repeats an existing answer';
    }
    const otherWords = wordSet(other.question);
    const shared = [...words].filter((word) => otherWords.has(word)).length;
    const union = new Set([...words, ...otherWords]).size;
    if (union > 0 && shared / union >= 0.6) return 'repeats an existing question';
    if (answer && containsPhrase(normalize(`${other.question} ${other.explanation}`), answer)) {
      return 'another question already gives this answer away';
    }
    const otherAnswer = normalize(other.options[other.correctIndex] ?? '');
    if (
      otherAnswer &&
      containsPhrase(normalize(`${question.question} ${question.explanation}`), otherAnswer)
    ) {
      return "gives away another question's answer";
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

export interface TriviaPrompt {
  system: string;
  user: string;
}

/**
 * Longest source text sent to the model (about 6,000 tokens). Longer articles
 * are cut down evenly across their sections rather than at the end, so
 * questions can come from the whole article and not just its opening sections.
 */
export const MAX_TRIVIA_SOURCE_CHARS = 24_000;

/** A section shorter than this after cutting is dropped rather than kept as a stub. */
const MIN_SECTION_CHARS = 120;

/** `text` split before each heading of exactly `level` equals signs. */
function splitAtHeadings(text: string, level: number): string[] {
  const marks = '='.repeat(level);
  const heading = new RegExp(`^${marks}[^=].*[^=]${marks}[ \\t]*$`, 'gm');
  const starts = [...text.matchAll(heading)].map((match) => match.index);
  if (!starts.length) return [text];
  if (starts[0] !== 0) starts.unshift(0);
  return starts.map((start, i) => text.slice(start, starts[i + 1]).trim()).filter(Boolean);
}

/** The start of `text`, at most `budget` long, ending on a paragraph or sentence. */
function cutAtBoundary(text: string, budget: number): string {
  if (text.length <= budget) return text;
  const head = text.slice(0, budget);
  const floor = budget * 0.6;
  const paragraph = head.lastIndexOf('\n');
  if (paragraph >= floor) return head.slice(0, paragraph).trim();
  const sentence = Math.max(head.lastIndexOf('. '), head.lastIndexOf('.\n'));
  if (sentence >= floor) return head.slice(0, sentence + 1).trim();
  const space = head.lastIndexOf(' ');
  return (space >= floor ? head.slice(0, space) : head).trim();
}

/**
 * Shares `budget` characters between `parts` (joined by newlines): each gets
 * an equal share, and a part shorter than its share passes what it doesn't
 * use on to the longer ones.
 */
function shareBudget(parts: readonly string[], budget: number): number[] {
  const shares = new Array<number>(parts.length).fill(0);
  let left = budget - (parts.length - 1);
  const bySize = parts.map((part, index) => ({ index, size: part.length }));
  bySize.sort((a, b) => a.size - b.size);
  for (const [i, { index, size }] of bySize.entries()) {
    const share = Math.max(0, Math.min(size, Math.floor(left / (bySize.length - i))));
    shares[index] = share;
    left -= share;
  }
  return shares;
}

/**
 * `text` cut down to `budget` characters, sharing the cut evenly between its
 * sections at `level` equals signs (then their subsections) so every part of
 * the article stays represented.
 */
function fitSections(text: string, budget: number, level: number): string {
  if (text.length <= budget) return text;
  if (level > 4) return cutAtBoundary(text, budget);
  const parts = splitAtHeadings(text, level);
  if (parts.length <= 1) return fitSections(text, budget, level + 1);
  const shares = shareBudget(parts, budget);
  return parts
    .map((part, i) => {
      const fitted = fitSections(part, shares[i] ?? 0, level + 1);
      // A whole short section stays; one cut down to a stub goes.
      return fitted === part || fitted.length >= MIN_SECTION_CHARS ? fitted : '';
    })
    .filter(Boolean)
    .join('\n');
}

/** Shorter than this, a text holds nothing to ask that its title does not say. */
const MIN_SOURCE_CHARS = 100;

/**
 * The Wikipedia text questions are drawn from: the whole article, cut evenly
 * across its sections when it is long. Its opening counts: it holds what the
 * subject is known for, battles never show it, and most articles are nothing
 * else. Leaving it out made questions obscure and most cards without any.
 */
export function triviaSource(card: TriviaSourceCard): string {
  const text = card.article?.trim() || card.extract.trim();
  if (text.length < MIN_SOURCE_CHARS) return '';
  return fitSections(text, MAX_TRIVIA_SOURCE_CHARS, 2);
}

/** Roughly one good question per this many characters of source text. */
const SOURCE_CHARS_PER_QUESTION = 300;

/**
 * How many questions to keep for a card: its rarity's pool, but no more than
 * its source text can support, and never fewer than one turn's worth.
 */
export function triviaPoolTarget(pool: number, asked: number, sourceLength: number): number {
  const supported = Math.floor(sourceLength / SOURCE_CHARS_PER_QUESTION);
  return Math.max(asked, Math.min(pool, supported));
}

/**
 * Builds the grounding prompt. Every fact in a question, its correct answer
 * and its explanation must come from the article text; only the wrong
 * options may be invented. Questions should reward knowing the topic, not
 * reading the card's title.
 */
export function buildTriviaPrompt(
  card: TriviaSourceCard,
  count: number,
  existing: readonly string[] = [],
): TriviaPrompt {
  const categories = card.categories.filter(isTopicalCategory);

  const system = [
    'You write the multiple-choice questions for a trading card game built on',
    'Wikipedia articles. Two players duel, or a group plays together, and each',
    'question is about the card on the table. Players see its title and picture,',
    'not its text. Most have never read the article.',
    '',
    'WHAT MAKES A GOOD QUESTION',
    '- A curious person who has not read the article has a fair chance: they can',
    '  half remember it, or reason from what the question and the title tell them.',
    '  They finish thinking "I should have known that" or "no way, really?",',
    '  never "how could anyone know that?".',
    '- It is about what makes this subject worth an article: what it is famous',
    '  for, why it mattered, how it works, what went wrong, what it led to, what',
    '  it was mistaken for, who was against it, where its name comes from.',
    '- Prefer the surprising, the funny, the dramatic and the human. If nobody',
    '  would repeat the answer to a friend, pick another fact.',
    '- Mix the shapes in a batch: why something happened, how something works,',
    '  what someone did next, what two things have in common, which claim about',
    '  the subject is true. At most a third may start with "Which" or "Who".',
    '',
    'GOOD (the style, not the facts, to copy):',
    '- Why did Thailand block YouTube in 2007?',
    '  A video insulting the king / A copyright fight / An election / A tax bill',
    '- What did YouTube once hide inside its video player as a joke?',
    '  A game of Snake / A secret chat room / A flight simulator / A radio',
    '- How does an anglerfish lure its prey in the dark?',
    '  With a glowing bait / By mimicking calls / With sticky webs / By scent',
    '',
    'BAD (never write these):',
    '- On what date did the company open its second office? (a date)',
    '- How many days after the video was posted did senators react? (a figure)',
    '- Which contractor supplied the first servers? (a name nobody knows)',
    '- The company was founded in _____ by two students. (not a question)',
    '- What is the FIFA World Cup? A sporting event / A reptile / A film genre / A',
    '  saint (everybody knows, and the wrong options are absurd)',
    '- How can a severed starfish arm help? It regrows / It sings / It turns into',
    '  a shell / It glows (nobody would pick the silly three)',
    '',
    'RULES FOR EVERY QUESTION',
    '- A complete question ending in a question mark. Never a sentence with a',
    '  word missing, never "complete the sentence".',
    '- Never ask for an exact date, year, age, number, amount, percentage or',
    '  measurement, and never make one the answer. When the era matters, use',
    '  decades or centuries, and only if a player could work it out.',
    '- Never ask for the name of a minor person, firm, committee, street or',
    '  document. A name may be the answer only if most people have heard it.',
    '- Ask only about facts stated in the ARTICLE TEXT. The question, the correct',
    '  answer and the explanation must all trace back to it. Never use outside',
    '  knowledge for the correct answer, and skip anything ambiguous.',
    '- When the article calls a story a myth, disputed or denied by the person it',
    '  is about, never mark it as the right answer.',
    "- Never make the answer guessable from the card title. Don't ask what the",
    "  subject is called, and don't use a correct answer that repeats a word from",
    '  the title.',
    '- Never ask what everybody already knows about the subject, such as what kind',
    '  of thing a famous subject is. Even an EASY question needs a second of thought.',
    "- Never put the correct answer, or part of it, in the question's wording. Nor",
    '  should the wording point to it: if the question names the Fourth Crusade, the',
    '  answer cannot be the crusaders.',
    '- Ask what a curious player could reason about or would enjoy learning. Skip',
    '  both schoolbook basics, such as which part of an atom holds its mass, and',
    "  footnote details, such as someone's university major or a committee's name.",
    '- Test each question as a player who never read the article. If common sense,',
    '  the wording or the one famous name among the options gives it away, replace',
    '  it: nobody needs the article to guess that a hockey player hurt their head,',
    '  or that a dying hero said they were not afraid. The guess most people would',
    '  make belongs among the WRONG options. If the truth is that guess, ask about',
    '  something else.',
    '- Many subjects are little known: a species, a voting district, a minor player',
    '  or town. There a detail from deep in the article is a coin toss. Ask about',
    '  the main thing instead: what it is, where in the world it is, how it lives',
    '  or works, what it is known for. Give one clue in the question that lets a',
    '  thoughtful player rule some options out. Here, asking what kind of thing it',
    '  is is fine if all four options are close. Never ask which larger district or',
    '  seat contains it, which statistical category someone led, or where the first',
    '  specimen was found.',
    '- Never ask about something that changes with time: an age, a current holder,',
    '  coach or team, a population, a total or record "so far" or "as of" a date.',
    '- Players have 15 seconds: one plain sentence of at most 25 words, and',
    '  options of one to seven words. Use everyday words; explain a technical',
    '  term or avoid it.',
    '- Never use the em dash. Use a comma, a colon or a plain hyphen instead.',
    '- The wrong options decide whether a question is any good. Write them as the',
    '  mistakes a fan of the topic would really make: the rival, the neighbour, the',
    '  sibling, the decade before, the other famous method, the popular myth.',
    '  Someone who has not read the article must hesitate between all four. If you',
    '  cannot think of three wrong options that close, ask about another fact.',
    '- The right option must never stand out as the odd one. If it says "only a few",',
    '  at least one wrong option limits things too; if it names two things, so do',
    '  the others. All four have the same tone, detail and length.',
    '- Wrong options must each be believable to someone who only half knows the',
    '  topic:',
    '  - The same kind of thing as the answer, from the same field and era, and',
    '    as likely at first sight. For a "why" or "how", three other sensible',
    '    explanations.',
    '  - Clearly false according to the article, never partly true.',
    '  - The same length, format and level of detail as the answer, so the',
    "    correct one doesn't stand out as the longest, most specific or only",
    '    qualified option.',
    '  - No joke options, no "all/none of the above", and no two options that',
    '    overlap or mean the same.',
    '- Difficulty, judged for a player who never read the article: EASY when most',
    '  adults would get it after a thought, MEDIUM when it takes some knowledge of',
    '  the topic or good reasoning, HARD when even someone who likes the topic may',
    '  get it wrong. A well-known fact is never HARD, however striking. Hard never',
    '  means obscure. Spread a batch across all three.',
    '- Never repeat a fact, an answer or a question already asked about this',
    '  subject. Give each question its own story, and never let an explanation',
    "  mention another question's answer.",
    '- The article\'s sections start with lines like "== Early life ==". Take the',
    '  best facts wherever they are, but no more than three questions in this',
    '  batch from any one section.',
    '- Write like a quiz host talking to friends. Refer to the subject by name,',
    '  or as he, she, it or they once it is clear who you mean - unless the',
    '  name is the answer. Never use stand-ins such as "the subject", "this',
    '  person", "this figure", "the article", "the text" or "according to the',
    '  article", and never a bare job title like "the mathematician" in place',
    '  of the name. The same goes for explanations.',
  ].join('\n');

  const user = [
    `Card title: "${card.displayTitle}"`,
    categories.length ? `Categories: ${categories.slice(0, 6).join(', ')}` : null,
    '',
    'ARTICLE TEXT:',
    triviaSource(card),
    '',
    ...(existing.length
      ? [
          'ALREADY ASKED (do not repeat these facts or stories, and do not mention these answers):',
          ...existing.map((q) => `- ${q}`),
          '',
        ]
      : []),
    `Write exactly ${count} distinct question(s) about this subject, each on a`,
    'different fact. Each needs exactly 4 options (one correct), a 0-based',
    'correctIndex, an explanation and a difficulty of EASY, MEDIUM or HARD.',
    'The explanation is shown to the player right after they answer: in at most',
    '40 words, confirm the answer and add the detail that makes it memorable.',
  ]
    .filter((line) => line !== null)
    .join('\n');

  return { system, user };
}

// ---------------------------------------------------------------------------
// Second reading
// ---------------------------------------------------------------------------

/**
 * The prompt for a second reading of new questions: answer each from the article
 * without being told which option was marked. The model that writes a question
 * sometimes marks the wrong answer, and a player would lose on the right one.
 * `orders[i][n]` is the stored index of the option shown n-th for question i.
 */
export function buildTriviaCheckPrompt(
  card: TriviaSourceCard,
  questions: readonly ValidatedTriviaQuestion[],
  random: () => number = Math.random,
): TriviaPrompt & { orders: number[][] } {
  const orders = questions.map((q) =>
    shuffle(
      q.options.map((_, index) => index),
      random,
    ),
  );
  const system = [
    'You check multiple-choice quiz questions against a Wikipedia article.',
    'Answer each one yourself, using only the ARTICLE TEXT. For every question,',
    'list the number of every option the article shows to be a right answer.',
    'Read the exact wording: how something was done, when and by whom all',
    'matter. If the article supports none of the options, give an empty list.',
    'Then judge the question as a player who has NOT read the article and only',
    'has general knowledge. In "giveaways", list the number of every option that',
    'player would dismiss at once: silly or impossible, a different kind of thing',
    'from the others, or far from this subject in era, place or field. An option',
    'the player would have to think about is not a giveaway.',
  ].join('\n');
  const user = [
    `Card title: "${card.displayTitle}"`,
    '',
    'ARTICLE TEXT:',
    triviaSource(card),
    '',
    'QUESTIONS:',
    ...questions.flatMap((q, i) => [
      `Question ${i}: ${q.question}`,
      ...orders[i]!.map((stored, shown) => `  ${shown}. ${q.options[stored]}`),
    ]),
  ].join('\n');
  return { system, user, orders };
}

const triviaCheckSchema = z.object({
  answers: z.array(
    z.object({
      question: z.number().int(),
      correct: z.array(z.number().int()),
      giveaways: z.array(z.number().int()),
    }),
  ),
});

/** One weak wrong option still leaves a choice of three; two make it a coin toss or less. */
const MOST_GIVEAWAYS = 1;

/**
 * For each question, why the second reading turns it down, or null: it did not find the marked
 * answer and no other, or too many wrong options fool nobody.
 */
export function secondReading(
  raw: unknown,
  questions: readonly ValidatedTriviaQuestion[],
  orders: readonly (readonly number[])[],
): (string | null)[] {
  // Not a `TriviaValidationError`: that parks the card for a day, and here only the check failed.
  const parsed = triviaCheckSchema.safeParse(raw);
  if (!parsed.success) throw new Error('The answer check returned an unreadable reply');
  return questions.map((q, i) => {
    const found = parsed.data.answers.filter((answer) => answer.question === i);
    const [shown] = found[0]?.correct ?? [];
    if (
      found.length !== 1 ||
      found[0]!.correct.length !== 1 ||
      orders[i]?.[shown!] !== q.correctIndex
    ) {
      return 'failed the answer check';
    }
    const weak = new Set(
      found[0]!.giveaways.filter((option) => option !== shown && orders[i]?.[option] !== undefined),
    );
    return weak.size > MOST_GIVEAWAYS ? 'wrong options are too easy to dismiss' : null;
  });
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
  /** Answers new questions again, for `confirmedQuestions`. */
  check(prompt: TriviaPrompt): Promise<unknown>;
}

/** JSON schema for the model's answer (structured outputs subset). */
const TRIVIA_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['questions'],
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['question', 'options', 'correctIndex', 'explanation', 'difficulty'],
        properties: {
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          correctIndex: { type: 'integer' },
          explanation: { type: 'string' },
          difficulty: { type: 'string', enum: [...DIFFICULTIES] },
        },
      },
    },
  },
};

const TRIVIA_CHECK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['answers'],
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['question', 'correct', 'giveaways'],
        properties: {
          question: { type: 'integer' },
          correct: { type: 'array', items: { type: 'integer' } },
          giveaways: { type: 'array', items: { type: 'integer' } },
        },
      },
    },
  },
};

/** Default generation model; override with `TRIVIA_GENERATION_MODEL`. */
export const DEFAULT_TRIVIA_MODEL = 'claude-sonnet-5-5';

/**
 * The SDK waits 10 minutes and asks three times by default, and Vercel stops the request at five.
 * Two tries fit in that; a long answer takes about a minute.
 */
const MODEL_TIMEOUT_MS = 140_000;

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

  /** One structured reply: current models reject forced tool use. */
  async function ask(prompt: TriviaPrompt, schema: Record<string, unknown>, doing: string) {
    // Imported lazily: keeps the SDK out of every module that merely reads
    // cached trivia (see the module doc comment above).
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const client = new Anthropic({ apiKey, timeout: MODEL_TIMEOUT_MS, maxRetries: 1 });
    const response = await client.messages.create({
      model,
      // Room for adaptive thinking plus up to 20 questions.
      max_tokens: 16000,
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
      output_config: { format: { type: 'json_schema', schema } },
    });

    if (response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens') {
      throw new TriviaValidationError(
        `Model stopped early (${response.stop_reason}) while ${doing}`,
      );
    }
    const text = response.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new TriviaValidationError('Model response was not valid JSON');
    }
  }

  return {
    // The schema fixes the shape; counts and ranges are checked afterwards by
    // `validateTriviaGeneration`, since structured outputs don't enforce them.
    generate: (prompt, count) => ask(prompt, TRIVIA_OUTPUT_SCHEMA, `writing ${count} question(s)`),
    check: (prompt) => ask(prompt, TRIVIA_CHECK_SCHEMA, 'checking answers'),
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
  | { status: 'no_source' }
  | { status: 'generated'; inserted: number; rejected: string[] }
  /**
   * `invalidOutput`: the model answered but its output was unusable
   * (refusal, cut off, malformed or the wrong count). Those calls are billed
   * and tend to repeat, unlike a timeout or an API outage.
   */
  | { status: 'error'; error: string; invalidOutput?: true };

/** Most questions asked of the model in one call; larger asks get samey. */
export const TRIVIA_BATCH_SIZE = 8;

/** Newest stored questions named in the prompt; repeats are checked against all of them. */
const MAX_LISTED_QUESTIONS = 40;

/**
 * Tops a card's cached trivia up to `perCard` questions. Idempotent: cards
 * that already have enough are skipped without calling the LLM, and a
 * partial existing set only asks for the shortfall rather than regenerating
 * everything. Cards with too little text are skipped.
 *
 * The shortfall is asked for in batches of at most `TRIVIA_BATCH_SIZE`, each
 * told what is already asked so the pool covers different facts. Questions
 * that give their answer away or repeat another are dropped; the next run
 * asks for replacements. Each batch is saved as it passes, so an error part
 * way keeps the earlier batches.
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
  if (!triviaSource(card)) return { status: 'no_source' };

  const stored = await prisma.triviaQuestion.findMany({
    where: { cardId: card.id },
    orderBy: { createdAt: 'asc' },
    select: { question: true, options: true, correctIndex: true, explanation: true },
  });
  const known: ExistingTriviaQuestion[] = stored.map((row) => ({
    question: row.question,
    options: row.options,
    correctIndex: row.correctIndex,
    explanation: row.explanation,
  }));
  const shortfall = target - known.length;
  if (shortfall <= 0) return { status: 'skipped', existing: known.length, target };

  let inserted = 0;
  const rejected: string[] = [];
  try {
    for (let remaining = shortfall; remaining > 0;) {
      const count = Math.min(TRIVIA_BATCH_SIZE, remaining);
      remaining -= count;
      const prompt = buildTriviaPrompt(
        card,
        count,
        known
          .slice(-MAX_LISTED_QUESTIONS)
          .map(
            (question) =>
              `${question.question} (answer: ${question.options[question.correctIndex] ?? ''})`,
          ),
      );
      const raw = await withRetries(() => client.generate(prompt, count), retry);
      const accepted: ValidatedTriviaQuestion[] = [];
      for (const question of validateTriviaGeneration(raw)) {
        // A reply can hold more than was asked: the spare ones stand in for any turned down here.
        if (accepted.length === count) break;
        const reason =
          tooSpecificReason(question) ??
          obviousQuestionReason(question, card.displayTitle) ??
          stiffWordingReason(question) ??
          duplicateQuestionReason(question, known);
        if (reason) {
          rejected.push(`${reason}: ${question.question}`);
        } else {
          accepted.push(question);
          known.push(question);
        }
      }
      if (!accepted.length) continue;
      const check = buildTriviaCheckPrompt(card, accepted);
      let turnedDown: (string | null)[];
      try {
        const reading = await withRetries(() => client.check(check), retry);
        turnedDown = secondReading(reading, accepted, check.orders);
      } catch (error) {
        // Nothing unchecked is saved, and the card is not parked for it.
        throw new Error(
          `Answer check failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      for (let i = accepted.length - 1; i >= 0; i -= 1) {
        if (!turnedDown[i]) continue;
        rejected.push(`${turnedDown[i]}: ${accepted[i]!.question}`);
        known.splice(known.indexOf(accepted[i]!), 1);
        accepted.splice(i, 1);
      }
      if (!accepted.length) continue;
      if (dryRun) {
        inserted += accepted.length;
        continue;
      }
      const result = await prisma.triviaQuestion.createMany({
        data: accepted.map((question) => ({
          cardId: card.id,
          question: question.question,
          options: question.options,
          correctIndex: question.correctIndex,
          explanation: question.explanation,
          difficulty: question.difficulty,
        })),
      });
      inserted += result.count;
    }
    return { status: 'generated', inserted, rejected };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      status: 'error',
      error: inserted ? `${message} (after saving ${inserted})` : message,
      ...(error instanceof TriviaValidationError ? { invalidOutput: true as const } : {}),
    };
  }
}

// ---------------------------------------------------------------------------
// Reads (battles)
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
 * No network call and no LLM - this is the only thing a live battle should
 * call. Returns fewer than `count` (or none) when the cache hasn't been
 * backfilled for this card yet.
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
export function toBattleQuestion(
  record: TriviaQuestionRecord,
  random: () => number = Math.random,
): BattleQuizQuestion {
  // Generated answers cluster in the middle positions, so serve the options
  // in a fresh order; the answer index follows its option.
  const [a = 0, b = 1, c = 2, d = 3] = shuffle([0, 1, 2, 3] as const, random);
  const order = [a, b, c, d] as const;
  const options = record.options;
  return {
    id: `trivia-${record.id}`,
    prompt: record.question,
    options: [options[a], options[b], options[c], options[d]],
    answerIndex: order.indexOf(record.correctIndex) as BattleQuizQuestion['answerIndex'],
    explanation: record.explanation,
  };
}

const DIFFICULTY_ORDER: Record<TriviaDifficulty, number> = { EASY: 0, MEDIUM: 1, HARD: 2 };

/**
 * Chooses `take` questions from a card's pool for one player: questions they
 * have never seen first (in random order), then the ones they saw longest
 * ago. The chosen set is asked from easiest to hardest.
 */
export function pickTrivia<T extends { id: string; difficulty: TriviaDifficulty }>(
  pool: readonly T[],
  take: number,
  seenAt: ReadonlyMap<string, number> = new Map(),
  random: () => number = Math.random,
): T[] {
  const unseen = shuffle(
    pool.filter((row) => !seenAt.has(row.id)),
    random,
  );
  const seen = shuffle(
    pool.filter((row) => seenAt.has(row.id)),
    random,
  ).sort((a, b) => (seenAt.get(a.id) ?? 0) - (seenAt.get(b.id) ?? 0));
  return [...unseen, ...seen]
    .slice(0, Math.max(0, Math.floor(take)))
    .sort((a, b) => DIFFICULTY_ORDER[a.difficulty] - DIFFICULTY_ORDER[b.difficulty]);
}

/**
 * Up to `perCard` cached questions per card (a number, or a count per card
 * id so each card's pick is final). With a `viewerId` (the player
 * who will answer), questions they haven't seen come first; see
 * `pickTrivia`. The pool and the viewer's history are read in parallel, so
 * a whole deck costs one round trip.
 *
 * A failed read is logged and returns an empty map, so matches fall back to
 * their built quizzes. A failed history read only loses the unseen preference.
 *
 * Inside a transaction, pass it as `db`: reading on a second connection while
 * holding one froze the site when ten players moved at once, each waiting for
 * a connection the others held. A failure there is thrown, as it has already
 * undone the transaction.
 */
export async function loadTriviaQuizzes(
  cardIds: readonly string[],
  perCard: number | ((cardId: string) => number),
  random: () => number = Math.random,
  viewerId?: string | null,
  db?: Prisma.TransactionClient,
): Promise<Map<string, BattleQuizQuestion[]>> {
  const client = db ?? prisma;
  const takeFor = (cardId: string) =>
    Math.max(0, Math.floor(typeof perCard === 'number' ? perCard : perCard(cardId)));
  const ids = [...new Set(cardIds)].filter((cardId) => takeFor(cardId) > 0);
  const quizzes = new Map<string, BattleQuizQuestion[]>();
  if (!ids.length) return quizzes;

  const [rows, history] = await Promise.all([
    client.triviaQuestion.findMany({ where: { cardId: { in: ids } } }).catch((error: unknown) => {
      if (db) throw error;
      console.error('[trivia] cached question read failed; using built quizzes:', error);
      return null;
    }),
    viewerId
      ? client.triviaSeen
          .findMany({
            where: { userId: viewerId, cardId: { in: ids } },
            select: { questionId: true, seenAt: true },
          })
          .catch((error: unknown) => {
            if (db) throw error;
            console.error('[trivia] seen-question read failed; picking at random:', error);
            return [];
          })
      : Promise.resolve([]),
  ]);
  if (!rows) return quizzes;

  const seenAt = new Map(history.map((row) => [row.questionId, row.seenAt.getTime()]));
  const byCard = new Map<string, typeof rows>();
  for (const row of rows) byCard.set(row.cardId, [...(byCard.get(row.cardId) ?? []), row]);
  for (const [cardId, stored] of byCard) {
    // Some pools were written before exact dates and figures were ruled out.
    const cardRows = stored.filter((row) => tooSpecificReason(row) === null);
    if (!cardRows.length) continue;
    quizzes.set(
      cardId,
      pickTrivia(cardRows, takeFor(cardId), seenAt, random).map((row) =>
        toBattleQuestion(toRecord(row), random),
      ),
    );
  }
  return quizzes;
}

/** How many stored questions of each card this player has never been asked (all, without one). */
export async function unseenTrivia(
  cardIds: readonly string[],
  viewerId?: string | null,
): Promise<Map<string, number>> {
  const where = { cardId: { in: [...cardIds] } };
  const [rows, history] = await Promise.all([
    prisma.triviaQuestion.findMany({
      where,
      select: { id: true, cardId: true, question: true, options: true, correctIndex: true },
    }),
    viewerId
      ? prisma.triviaSeen.findMany({
          where: { userId: viewerId, ...where },
          select: { questionId: true },
        })
      : [],
  ]);
  const seen = new Set(history.map((row) => row.questionId));
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (seen.has(row.id) || tooSpecificReason(row) !== null) continue;
    counts.set(row.cardId, (counts.get(row.cardId) ?? 0) + 1);
  }
  return counts;
}

const TRIVIA_ID_PREFIX = 'trivia-';

/**
 * Records that `viewerId` was just asked these questions, so their next
 * quizzes prefer others. Takes battle questions as served; built (non-trivia)
 * questions are ignored. One statement, and it never throws: a failed write only
 * means a question may come round again sooner. Inside a transaction, pass it
 * as `db` (see `loadTriviaQuizzes`); there a failure is thrown.
 */
export async function markTriviaSeen(
  viewerId: string | null | undefined,
  questions: readonly Pick<BattleQuizQuestion, 'id'>[],
  db?: Prisma.TransactionClient,
): Promise<void> {
  const ids = questions
    .map((question) => question.id)
    .filter((id) => id.startsWith(TRIVIA_ID_PREFIX))
    .map((id) => id.slice(TRIVIA_ID_PREFIX.length));
  if (!viewerId || !ids.length) return;
  try {
    await (db ?? prisma).$executeRaw`
      INSERT INTO "trivia_seen" ("userId", "questionId", "cardId", "seenAt")
      SELECT ${viewerId}, q."id", q."cardId", NOW()
      FROM "trivia_questions" q
      WHERE q."id" = ANY(${ids}::text[])
      ON CONFLICT ("userId", "questionId") DO UPDATE SET "seenAt" = EXCLUDED."seenAt"`;
  } catch (error) {
    if (db) throw error;
    console.error('[trivia] could not record seen questions:', error);
  }
}

/** Cached trivia first, then built questions, capped at `count`. */
export function withTrivia(
  trivia: readonly BattleQuizQuestion[] | undefined,
  built: readonly BattleQuizQuestion[],
  count: number,
): BattleQuizQuestion[] {
  return [...(trivia ?? []), ...built].slice(0, Math.max(0, Math.floor(count)));
}
