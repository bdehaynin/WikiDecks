/** Explicit maintenance command; does not change rarity or ownership. */
import 'dotenv/config';
import { prisma } from '../src/lib/prisma';
import { getArticleMetrics } from '../src/lib/wikipedia';
import { getArticleQuality } from '../src/lib/article-quality';
import { computeAtk, computeDef, STATS_VERSION } from '../src/lib/scoring';

async function main() {
  let cursor: string | undefined;
  let updated = 0;
  for (;;) {
    const cards = await prisma.card.findMany({
      where: { statsVersion: { lt: STATS_VERSION } },
      select: { id: true, wikiTitle: true, rarity: true },
      orderBy: { id: 'asc' },
      take: 20,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (!cards.length) break;
    const metrics = await getArticleMetrics(
      cards.map((card) => card.wikiTitle),
      { includeContent: false },
    );
    for (const card of cards) {
      const input = metrics.get(card.wikiTitle);
      if (!input || input.sizeBytes <= 0)
        throw new Error(`Missing revision size: ${card.wikiTitle}`);
      const quality = await getArticleQuality(input.revisionId);
      await prisma.card.updateMany({
        where: { id: card.id, statsVersion: { lt: STATS_VERSION } },
        data: {
          atk: computeAtk(input.sizeBytes, card.rarity),
          def: computeDef(quality.qScore),
          articleBytes: input.sizeBytes,
          revisionId: input.revisionId,
          qScore: quality.qScore,
          qualitySource: quality.source,
          statsVersion: STATS_VERSION,
          defAt: new Date(),
        },
      });
      updated++;
    }
    cursor = cards.at(-1)!.id;
    console.warn(`Refreshed ${updated} cards`);
  }
}
main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
