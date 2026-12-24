/**
 * lib/server/trivia-on-demand.ts
 * ---------------------------------------------------------------------------
 * Has a light model write the questions of a battle when that battle starts,
 * so a card is asked about differently each time it is played (owner's
 * decision, 2026-12-24).
 *
 * When a deck locks (or a group gathers), the request schedules the writing
 * with `after()`: the response goes out at once and the function keeps
 * running until the questions are saved. Only what the answering player lacks
 * is written: enough questions they have never seen, and one to spare. The
 * model is told what was already asked about the card. A defender who opens
 * their first question too early waits a few seconds (`waitForTrivia`), then
 * gets the questions the game builds itself.
 *
 * Each card is claimed with one conditional UPDATE on `trivia_requested_at`,
 * so concurrent requests on any instance write for it once. A run that saved
 * something releases its claim. Otherwise:
 * - failed run (timeout, API outage): retried after `TRIVIA_RETRY_MS`;
 * - refused, cut off or malformed answers (billed, and they tend to repeat),
 *   no text, or an article with nothing left to ask: `TRIVIA_PARKED_MS`.
 * `TRIVIA_ON_DEMAND_DAILY_CARDS` (default 300) caps how many times a card is
 * written for in 24 hours, which bounds the API spend.
 */

import 'server-only';
import { after } from 'next/server';

import { prisma } from '@/lib/prisma';
import { tacticalQuestionsForRarity } from '@/lib/battles';
import { getArticlePlainText } from '@/lib/wikipedia';
import {
  createAnthropicTriviaClient,
  generateTriviaForCard,
  triviaSource,
  unseenTrivia,
  type TriviaGenerationOutcome,
  type TriviaLLMClient,
} from '@/lib/server/trivia';

/** A claim older than this is treated as a failed run and can be retried. */
export const TRIVIA_RETRY_MS = 15 * 60 * 1000;
/** How long to leave a card the model cannot write for, before trying again. */
export const TRIVIA_PARKED_MS = 24 * 60 * 60 * 1000;
/** Every this many characters of article hold one more question. */
const CHARS_PER_QUESTION = 150;
/** Written on top of what is needed: the checks reject some. */
const SPARE_QUESTIONS = 1;
const DEFAULT_DAILY_CARDS = 300;
const DAY_MS = 24 * 60 * 60 * 1000;

function dailyCardLimit(): number {
  const parsed = Number.parseInt(process.env.TRIVIA_ON_DEMAND_DAILY_CARDS ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_DAILY_CARDS;
}

export interface TriviaRequest {
  /** The player who will answer: questions they have seen do not count. */
  viewerId?: string | null;
  /** Questions wanted per card; one defense's worth for its rarity when left out. */
  count?: number;
}

/** How many questions each card still lacks for this player; cards with enough are left out. */
async function missingQuestions(
  cardIds: readonly string[],
  { viewerId, count }: TriviaRequest,
): Promise<Map<string, number>> {
  const [cards, unseen] = await Promise.all([
    prisma.card.findMany({
      where: { id: { in: [...cardIds] } },
      select: { id: true, rarity: true },
    }),
    unseenTrivia(cardIds, viewerId),
  ]);
  return new Map(
    cards
      .map(({ id, rarity }): [string, number] => [
        id,
        (count ?? tacticalQuestionsForRarity(rarity)) - (unseen.get(id) ?? 0),
      ])
      .filter(([, missing]) => missing > 0),
  );
}

/**
 * Claims the cards that lack questions for this player and that nobody is
 * writing for, within today's budget. Returns how many each one lacks; every
 * other card is already covered.
 */
export async function claimCardsForTrivia(
  cardIds: readonly string[],
  request: TriviaRequest = {},
  now: Date = new Date(),
): Promise<Map<string, number>> {
  const ids = [...new Set(cardIds)].filter(Boolean);
  const claims = new Map<string, number>();
  if (!ids.length) return claims;
  const missing = await missingQuestions(ids, request);
  if (!missing.size) return claims;
  // Today's runs: claims still held, and saved ones (one card, one minute). Two index
  // reads: joined with OR they scanned every card, 43 s in Production.
  const dayAgo = new Date(now.getTime() - DAY_MS);
  const [counted] = await prisma.$queryRaw<Array<{ started: bigint }>>`
    SELECT (
      SELECT count(*) FROM "cards" AS c
      WHERE c."trivia_requested_at" > ${dayAgo} AND c."trivia_requested_at" <= ${now}
    ) + (
      SELECT count(DISTINCT (t."cardId", date_trunc('minute', t."createdAt")))
      FROM "trivia_questions" AS t WHERE t."createdAt" > ${dayAgo}
    ) AS started`;
  const room = dailyCardLimit() - Number(counted?.started ?? 0);
  if (room <= 0) return claims;
  // Claims further ahead than a card is ever parked date from an older version.
  const claimed = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE "cards" AS c SET "trivia_requested_at" = ${now}
    WHERE c."id" = ANY(${[...missing.keys()]}::text[])
      AND (c."trivia_requested_at" IS NULL
        OR c."trivia_requested_at" < ${new Date(now.getTime() - TRIVIA_RETRY_MS)}
        OR c."trivia_requested_at" > ${new Date(now.getTime() + TRIVIA_PARKED_MS)})
    RETURNING c."id"`;
  // The budget check and the claim aren't atomic, so a burst can overshoot
  // by a deck or two; release anything past the room left.
  for (const { id } of claimed.slice(0, room)) claims.set(id, missing.get(id) ?? 1);
  const released = claimed.slice(room).map((row) => row.id);
  if (released.length) {
    await prisma.card.updateMany({
      where: { id: { in: released } },
      data: { triviaRequestedAt: null },
    });
  }
  return claims;
}

/**
 * Writes the questions each claimed card lacks, then releases or spaces its
 * claim (see the file header). Never throws: errors are logged and the claim
 * stays, so a later battle retries after `TRIVIA_RETRY_MS`.
 */
export async function generateClaimedTrivia(
  claims: ReadonlyMap<string, number>,
  client?: TriviaLLMClient,
): Promise<Map<string, TriviaGenerationOutcome>> {
  const outcomes = new Map<string, TriviaGenerationOutcome>();
  if (!claims.size) return outcomes;
  const cards = await prisma.card.findMany({
    where: { id: { in: [...claims.keys()] } },
    select: {
      id: true,
      displayTitle: true,
      wikiTitle: true,
      extract: true,
      snippet: true,
      categories: true,
    },
  });
  const llm = client ?? createAnthropicTriviaClient();
  await Promise.all(
    cards.map(async (row) => {
      try {
        const missing = claims.get(row.id) ?? 1;
        const [article, stored] = await Promise.all([
          getArticlePlainText(row.wikiTitle),
          prisma.triviaQuestion.count({ where: { cardId: row.id } }),
        ]);
        const card = { ...row, article };
        // A short article runs out of things to ask: then its oldest questions come round again.
        const most = Math.max(missing, Math.floor(triviaSource(card).length / CHARS_PER_QUESTION));
        const perCard = Math.min(stored + missing + SPARE_QUESTIONS, most);
        const outcome = await generateTriviaForCard({ card, perCard, client: llm });
        outcomes.set(row.id, outcome);
        if (outcome.status === 'error') {
          console.error('[trivia-on-demand] generation failed', row.id, outcome.error);
          // A 15-minute retry suits outages, but a card the model keeps
          // answering unusably would be paid for again on every battle.
          if (!outcome.invalidOutput) return;
        }
        // Everything rejected: the claim stays, which spaces the next try.
        if (outcome.status === 'generated' && !outcome.inserted) return;
        await prisma.card.update({
          where: { id: row.id },
          data: {
            triviaRequestedAt:
              outcome.status === 'generated' ? null : new Date(Date.now() + TRIVIA_PARKED_MS),
          },
        });
      } catch (error) {
        console.error('[trivia-on-demand] generation failed', row.id, error);
      }
    }),
  );
  return outcomes;
}

/**
 * Schedules the writing of any questions these cards lack, after the current
 * response is sent. Safe to call from any request: it does nothing without an
 * API key, and never throws into the caller.
 */
export function requestTriviaFor(cardIds: readonly string[], request: TriviaRequest = {}): void {
  if (!cardIds.length || !process.env.ANTHROPIC_API_KEY) return;
  try {
    after(async () => {
      try {
        await generateClaimedTrivia(await claimCardsForTrivia(cardIds, request));
      } catch (error) {
        console.error('[trivia-on-demand] could not generate trivia', error);
      }
    });
  } catch (error) {
    // Outside a request (scripts, tests): nothing to run after.
    console.error('[trivia-on-demand] could not schedule generation', error);
  }
}

/** Longest a defender waits for their questions. */
export const TRIVIA_WAIT_MS = 12_000;
const TRIVIA_POLL_MS = 700;
/** A claim older than this is a run that died, not one still writing. */
const WRITING_MS = 60_000;

/**
 * Waits while a card's questions for this player are being written, at most
 * `TRIVIA_WAIT_MS`. Returns at once when they are ready or nobody is writing.
 * Call it outside a transaction: it would hold a connection while it waits.
 */
export async function waitForTrivia(cardId: string, viewerId: string): Promise<void> {
  if (!process.env.ANTHROPIC_API_KEY) return;
  const until = Date.now() + TRIVIA_WAIT_MS;
  try {
    while (Date.now() < until) {
      const card = await prisma.card.findUnique({
        where: { id: cardId },
        select: { triviaRequestedAt: true },
      });
      const since = Date.now() - (card?.triviaRequestedAt?.getTime() ?? 0);
      if (since < 0 || since > WRITING_MS) return;
      if (!(await missingQuestions([cardId], { viewerId })).size) return;
      await new Promise((resolve) => setTimeout(resolve, TRIVIA_POLL_MS));
    }
  } catch (error) {
    console.error('[trivia-on-demand] could not wait for trivia', error);
  }
}
