/**
 * Pre-generates and caches multiple-choice trivia questions per card
 * (`TriviaQuestion`) so live duels never call an LLM on the fly.
 *
 * All generation/validation logic lives in `src/lib/server/trivia.ts`; this
 * is a thin CLI that selects cards, fetches each one's article body (past
 * the lead the card itself shows), runs a bounded number of them
 * concurrently, and reports progress.
 *
 * Each card gets its rarity's pool (`TRIVIA_POOL_PER_RARITY`), capped by
 * how much article text there is. `--per-card` overrides the pool size.
 *
 * Usage:
 *   npm run trivia:generate -- --limit=200
 *   npm run trivia:generate -- --card-id=abc123 --dry-run
 *   npm run trivia:generate -- --per-card=5 --concurrency=4
 */
import 'dotenv/config';
import { z } from 'zod';

import { tacticalQuestionsForRarity, triviaPoolForRarity } from '../src/lib/battles';
import { prisma } from '../src/lib/prisma';
import type { RarityTier } from '../src/lib/scoring';
import {
  createAnthropicTriviaClient,
  generateTriviaForCard,
  triviaPoolTarget,
  triviaSource,
  type TriviaSourceCard,
} from '../src/lib/server/trivia';
import { getArticlePlainText } from '../src/lib/wikipedia';

const arg = (name: string) =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name: string) => process.argv.includes(`--${name}`);
const report = (event: Record<string, unknown>) =>
  process.stdout.write(JSON.stringify(event) + '\n');

/** Runs `worker` over `items` with at most `concurrency` in flight. */
async function runBounded<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  async function lane(): Promise<void> {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      await worker(items[index] as T);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => lane()));
}

async function main() {
  const perCardArg = arg('per-card');
  const perCardOverride =
    perCardArg === undefined ? null : z.coerce.number().int().min(1).max(40).parse(perCardArg);
  const poolFor = (rarity: RarityTier) => perCardOverride ?? triviaPoolForRarity(rarity);
  const limit = z.coerce
    .number()
    .int()
    .min(1)
    .max(100_000)
    .parse(arg('limit') ?? '500');
  const concurrency = z.coerce
    .number()
    .int()
    .min(1)
    .max(10)
    .parse(arg('concurrency') ?? '3');
  const cardId = arg('card-id');
  const dryRun = flag('dry-run');

  const select = {
    id: true,
    displayTitle: true,
    wikiTitle: true,
    rarity: true,
    extract: true,
    snippet: true,
    categories: true,
    _count: { select: { triviaQuestions: true } },
  } as const;

  // `--limit` counts only cards still short of their pool, so repeated runs
  // move on to new cards instead of re-selecting already-filled ones.
  type SelectedCard = TriviaSourceCard & { wikiTitle: string; rarity: RarityTier };
  const cards: SelectedCard[] = [];
  if (cardId) {
    const card = await prisma.card.findUnique({ where: { id: cardId }, select });
    if (!card) throw new Error(`No card found with id ${cardId}`);
    cards.push(card);
  } else {
    let cursor: string | undefined;
    while (cards.length < limit) {
      const page = await prisma.card.findMany({
        where: cursor ? { id: { gt: cursor } } : undefined,
        select,
        orderBy: { id: 'asc' },
        take: 500,
      });
      if (!page.length) break;
      for (const card of page) {
        if (card._count.triviaQuestions < poolFor(card.rarity) && cards.length < limit)
          cards.push(card);
      }
      cursor = page.at(-1)!.id;
    }
  }

  // Dry-run still calls the LLM (so validation failures surface here, before
  // anyone relies on this run) - it only skips the final database write.
  const client = createAnthropicTriviaClient();

  let generated = 0;
  let skipped = 0;
  let failed = 0;
  let rejected = 0;
  let processed = 0;

  await runBounded(cards, concurrency, async (selected) => {
    // Questions come from the article body only, never the card's own text
    // (players can read it); a fetch failure means no source, so the card is
    // skipped and picked up by the next run.
    const article = await getArticlePlainText(selected.wikiTitle).catch(() => '');
    const card: SelectedCard = { ...selected, article };
    const perCard = triviaPoolTarget(
      poolFor(card.rarity),
      tacticalQuestionsForRarity(card.rarity),
      triviaSource(card).length,
    );
    const outcome = await generateTriviaForCard({
      card,
      perCard,
      client,
      dryRun,
    });
    processed += 1;
    if (outcome.status === 'skipped' || outcome.status === 'no_source') {
      skipped += 1;
      report({ event: 'skipped', cardId: card.id, title: card.displayTitle, ...outcome });
    } else if (outcome.status === 'generated') {
      generated += outcome.inserted;
      rejected += outcome.rejected.length;
      report({ event: 'generated', cardId: card.id, title: card.displayTitle, ...outcome });
    } else {
      failed += 1;
      report({ event: 'error', cardId: card.id, title: card.displayTitle, ...outcome });
    }
    if (processed % 25 === 0) {
      report({
        event: 'progress',
        processed,
        total: cards.length,
        generated,
        rejected,
        skipped,
        failed,
      });
    }
  });

  report({ event: 'complete', total: cards.length, generated, rejected, skipped, failed, dryRun });
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : 'Trivia generation failed');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
