/**
 * lib/server/steady-transaction.ts
 * ---------------------------------------------------------------------------
 * A transaction that starts over when PostgreSQL undoes it for colliding with another one.
 * Trades and bids lock the players before the cards, while recycling or opening a pack meets
 * them in another order: two at the same instant can wait for each other, and one is undone.
 *
 * `run` may be called more than once, so it only reads and writes the database.
 */

import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { retryOnConflict } from './transaction-errors';

export function steadyTransaction<T>(
  run: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: { maxWait?: number; timeout?: number },
): Promise<T> {
  return retryOnConflict(() => prisma.$transaction(run, options));
}
