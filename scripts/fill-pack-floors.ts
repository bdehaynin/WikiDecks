/**
 * scripts/fill-pack-floors.ts
 * ---------------------------------------------------------------------------
 * One-off catalogue grove: mint Commons and Uncommons until each tier
 * reaches `MIN_STOCK_PER_TIER`, so pack openings deal full local packs
 * instead of walking down to empty tiers.
 *
 * Openings restock in the background from then on; this script only levels
 * a thin catalogue once (safe to re-run: it stops as soon as both floors
 * hold). Legendary is deliberately skipped - natural Legendaries
 * essentially never occur at random, so hunting them would burn API calls
 * for nothing; Legendary rolls draw from local stock and walk down.
 */
import 'dotenv/config';

import type { RarityTier } from '../src/lib/scoring';
import { prisma } from '../src/lib/prisma';
import { MIN_STOCK_PER_TIER, mintCardForTier } from '../src/lib/server/pack-resolver';

const FLOORS: ReadonlyArray<{ tier: RarityTier; floor: number }> = [
  { tier: 'COMMON', floor: MIN_STOCK_PER_TIER },
  { tier: 'PC', floor: MIN_STOCK_PER_TIER },
];

const MAX_ROUNDS = 600;

async function count(tier: RarityTier): Promise<number> {
  return prisma.card.count({ where: { rarity: tier } });
}

async function main(): Promise<void> {
  const used = new Set<string>();
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const counts = await Promise.all(FLOORS.map(({ tier }) => count(tier)));
    const done = FLOORS.every(({ floor }, index) => (counts[index] as number) >= floor);
    if (done) {
      console.warn(
        `floors stocked: ${FLOORS.map(({ tier }, i) => `${tier}=${counts[i]}`).join(', ')}`,
      );
      return;
    }
    for (const [position, { tier, floor }] of FLOORS.entries()) {
      if ((counts[position] as number) < floor) {
        await mintCardForTier(tier, used).catch(() => null);
      }
    }
    if (round % 10 === 9) {
      const now = await Promise.all(FLOORS.map(({ tier }) => count(tier)));
      console.warn(
        `round ${round + 1}: ${FLOORS.map(({ tier }, i) => `${tier}=${now[i]}`).join(', ')}`,
      );
    }
  }
  throw new Error(`floors unmet after ${MAX_ROUNDS} rounds`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
