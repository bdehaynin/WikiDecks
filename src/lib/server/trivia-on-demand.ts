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
 * Each card is claimed with one conditional UPDATE on `trivia_requested_at`,
 * so concurrent requests on any instance generate it once. A failed run is
 * retried by the next duel after `TRIVIA_RETRY_MS`; an article with no body
 * to write from is not looked at again for `TRIVIA_NO_SOURCE_RETRY_MS`.
 * `TRIVIA_ON_DEMAND_DAILY_CARDS` (default 300) caps how many cards can start
 * generating in 24 hours, which bounds the API spend.
 */

import 'server-only';
import { after } from 'next/server';

import { prisma } from '@/lib/prisma';
import { tacticalQuestionsForRarity, triviaPoolForRarity } from '@/lib/battles';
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
/** How long to leave an article with no body before checking it again. */
export const TRIVIA_NO_SOURCE_RETRY_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_DAILY_CARDS = 300;
const DAY_MS = 24 * 60 * 60 * 1000;

function dailyCardLimit(): number {
  const parsed = Number.parseInt(process.env.TRIVIA_ON_DEMAND_DAILY_CARDS ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_DAILY_CARDS;
}

/**
 * Claims the cards that have no trivia and no recent claim, within today's
 * budget. Returns the claimed ids; every other id is already covered.
 */
export async function claimCardsForTrivia(
  cardIds: readonly string[],
  now: Date = new Date(),
): Promise<string[]> {
  const ids = [...new Set(cardIds)].filter(Boolean);
  if (!ids.length) return [];
  const limit = dailyCardLimit();
  const [counted] = await prisma.$queryRaw<Array<{ started: bigint }>>`
    SELECT count(*) AS started FROM "cards"
    WHERE "trivia_requested_at" > ${new Date(now.getTime() - DAY_MS)}
      AND "trivia_requested_at" <= ${now}`;
  const room = limit - Number(counted?.started ?? 0);
  if (room <= 0) return [];
  const claimed = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE "cards" AS c SET "trivia_requested_at" = ${now}
    WHERE c."id" = ANY(${ids}::text[])
      AND (c."trivia_requested_at" IS NULL
        OR c."trivia_requested_at" < ${new Date(now.getTime() - TRIVIA_RETRY_MS)})
      AND NOT EXISTS (SELECT 1 FROM "trivia_questions" t WHERE t."cardId" = c."id")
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
 * Generates the full rarity pool for each claimed card from its article
 * body, saving each batch as it is written. Never throws: errors are logged
 * and the claim stays, so a later duel retries after `TRIVIA_RETRY_MS`.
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
        const outcome = await generateTriviaForCard({
          card,
          perCard: triviaPoolTarget(
            triviaPoolForRarity(row.rarity),
            tacticalQuestionsForRarity(row.rarity),
            triviaSource(card).length,
          ),
          client: llm,
        });
        outcomes.set(row.id, outcome);
        if (outcome.status === 'no_source') {
          await prisma.card.update({
            where: { id: row.id },
            data: { triviaRequestedAt: new Date(Date.now() + TRIVIA_NO_SOURCE_RETRY_MS) },
          });
        } else if (outcome.status === 'error') {
          console.error('[trivia-on-demand] generation failed', row.id, outcome.error);
        }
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
