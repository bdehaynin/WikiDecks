/**
 * lib/server/trivia-on-demand.ts
 * ---------------------------------------------------------------------------
 * Generates a card's trivia the first time it is played, instead of
 * backfilling the whole catalogue up front.
 *
 * When a player locks a duel deck (or proposes a group card), the request
 * schedules generation with `after()`: the response goes out at once and the
 * function keeps running until the questions are saved. Duels never wait on
 * it. A card's quiz uses the article-built backup questions until its
 * trivia exists; Wiki Battle swaps the trivia in when the card attacks (see
 * `refreshQuizForAttack` in wiki-battles.ts).
 *
 * A card qualifies while it has fewer questions than its rarity's pool, so
 * a pool left short (a run that stopped part way, or questions rejected by
 * the checks) is topped up later; only the missing questions are written.
 * Each card is claimed with one conditional UPDATE on `trivia_requested_at`,
 * so concurrent requests on any instance generate it once. After a run the
 * claim is moved into the future to space the next look at the card:
 * - failed run (timeout, API outage): retried by the next duel after
 *   `TRIVIA_RETRY_MS`;
 * - run the model answered unusably (refusal, cut off, malformed): those
 *   calls are billed and tend to repeat, so `TRIVIA_SHORT_RETRY_MS`;
 * - still short after a run: `TRIVIA_SHORT_RETRY_MS`, so rejections can't
 *   loop on the API;
 * - full for what its article supports, or no text: `TRIVIA_NO_SOURCE_RETRY_MS`.
 * `TRIVIA_ON_DEMAND_DAILY_CARDS` (default 300) caps how many cards can be
 * written for in 24 hours, which bounds the API spend.
 */

import 'server-only';
import { after } from 'next/server';

import { prisma } from '@/lib/prisma';
import {
  TRIVIA_POOL_PER_RARITY,
  tacticalQuestionsForRarity,
  triviaPoolForRarity,
} from '@/lib/battles';
import { getArticlePlainText } from '@/lib/wikipedia';
import {
  createAnthropicTriviaClient,
  generateTriviaForCard,
  triviaPoolTarget,
  triviaSource,
  type TriviaGenerationOutcome,
  type TriviaLLMClient,
} from '@/lib/server/trivia';

/** A claim older than this is treated as a failed run and can be retried. */
export const TRIVIA_RETRY_MS = 15 * 60 * 1000;
/** How long to wait before topping up a pool a run left short. */
export const TRIVIA_SHORT_RETRY_MS = 24 * 60 * 60 * 1000;
/**
 * How long to leave a card whose article has no text, or whose pool is as
 * full as its article supports, before checking it again.
 */
export const TRIVIA_NO_SOURCE_RETRY_MS = 30 * 24 * 60 * 60 * 1000;
const RARITIES = Object.keys(TRIVIA_POOL_PER_RARITY);
const POOLS = Object.values(TRIVIA_POOL_PER_RARITY);
const DEFAULT_DAILY_CARDS = 300;
const DAY_MS = 24 * 60 * 60 * 1000;

function dailyCardLimit(): number {
  const parsed = Number.parseInt(process.env.TRIVIA_ON_DEMAND_DAILY_CARDS ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_DAILY_CARDS;
}

/**
 * Claims the cards whose trivia pool is below their rarity's size and that
 * have no recent claim, within today's budget. Returns the claimed ids;
 * every other id is already covered.
 */
export async function claimCardsForTrivia(
  cardIds: readonly string[],
  now: Date = new Date(),
): Promise<string[]> {
  const ids = [...new Set(cardIds)].filter(Boolean);
  if (!ids.length) return [];
  const limit = dailyCardLimit();
  // Today's cards: claimed in the last day, or given questions in it (a
  // finished run moves its claim into the future, but still counts). Two
  // index reads: joined with OR they scanned every card, 43 s in Production.
  const dayAgo = new Date(now.getTime() - DAY_MS);
  const [counted] = await prisma.$queryRaw<Array<{ started: bigint }>>`
    SELECT count(*) AS started FROM (
      SELECT c."id" FROM "cards" AS c
      WHERE c."trivia_requested_at" > ${dayAgo} AND c."trivia_requested_at" <= ${now}
      UNION
      SELECT t."cardId" FROM "trivia_questions" AS t WHERE t."createdAt" > ${dayAgo}
    ) AS today`;
  const room = limit - Number(counted?.started ?? 0);
  if (room <= 0) return [];
  const claimed = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE "cards" AS c SET "trivia_requested_at" = ${now}
    FROM unnest(${RARITIES}::text[], ${POOLS}::int[]) AS p(rarity, pool)
    WHERE c."id" = ANY(${ids}::text[])
      AND p.rarity = c."rarity"::text
      AND (c."trivia_requested_at" IS NULL
        OR c."trivia_requested_at" < ${new Date(now.getTime() - TRIVIA_RETRY_MS)})
      AND (SELECT count(*) FROM "trivia_questions" t WHERE t."cardId" = c."id") < p.pool
    RETURNING c."id"`;
  // The budget check and the claim aren't atomic, so a burst can overshoot
  // by a deck or two; release anything past the room left.
  const kept = claimed.slice(0, room).map((row) => row.id);
  const released = claimed.slice(room).map((row) => row.id);
  if (released.length) {
    await prisma.card.updateMany({
      where: { id: { in: released } },
      data: { triviaRequestedAt: null },
    });
  }
  return kept;
}

/**
 * Tops each claimed card's pool up to what its rarity and article support,
 * saving each batch as it is written, then spaces the card's next claim (see
 * the file header). Never throws: errors are logged and the claim stays, so
 * a later duel retries after `TRIVIA_RETRY_MS`.
 */
export async function generateClaimedTrivia(
  cardIds: readonly string[],
  client?: TriviaLLMClient,
): Promise<Map<string, TriviaGenerationOutcome>> {
  const outcomes = new Map<string, TriviaGenerationOutcome>();
  if (!cardIds.length) return outcomes;
  const cards = await prisma.card.findMany({
    where: { id: { in: [...cardIds] } },
    select: {
      id: true,
      displayTitle: true,
      wikiTitle: true,
      rarity: true,
      extract: true,
      snippet: true,
      categories: true,
    },
  });
  const llm = client ?? createAnthropicTriviaClient();
  await Promise.all(
    cards.map(async (row) => {
      try {
        const article = await getArticlePlainText(row.wikiTitle);
        const card = { ...row, article };
        const target = triviaPoolTarget(
          triviaPoolForRarity(row.rarity),
          tacticalQuestionsForRarity(row.rarity),
          triviaSource(card).length,
        );
        const outcome = await generateTriviaForCard({ card, perCard: target, client: llm });
        outcomes.set(row.id, outcome);
        if (outcome.status === 'error') {
          console.error('[trivia-on-demand] generation failed', row.id, outcome.error);
          // A 15-minute retry suits outages, but a card the model keeps
          // answering unusably would be paid for again on every duel.
          if (outcome.invalidOutput) {
            await prisma.card.update({
              where: { id: row.id },
              data: { triviaRequestedAt: new Date(Date.now() + TRIVIA_SHORT_RETRY_MS) },
            });
          }
          return;
        }
        let wait = TRIVIA_NO_SOURCE_RETRY_MS;
        if (outcome.status === 'generated') {
          const stored = await prisma.triviaQuestion.count({ where: { cardId: row.id } });
          if (stored < target) wait = TRIVIA_SHORT_RETRY_MS;
        }
        await prisma.card.update({
          where: { id: row.id },
          data: { triviaRequestedAt: new Date(Date.now() + wait) },
        });
      } catch (error) {
        console.error('[trivia-on-demand] generation failed', row.id, error);
      }
    }),
  );
  return outcomes;
}

/**
 * Schedules trivia generation for any of these cards that lack it, after the
 * current response is sent. Safe to call from any request: it does nothing
 * without an API key, and never throws into the caller.
 */
export function requestTriviaFor(cardIds: readonly string[]): void {
  if (!cardIds.length || !process.env.ANTHROPIC_API_KEY) return;
  try {
    after(async () => {
      try {
        const claimed = await claimCardsForTrivia(cardIds);
        await generateClaimedTrivia(claimed);
      } catch (error) {
        console.error('[trivia-on-demand] could not generate trivia', error);
      }
    });
  } catch (error) {
    // Outside a request (scripts, tests): nothing to run after.
    console.error('[trivia-on-demand] could not schedule generation', error);
  }
}
