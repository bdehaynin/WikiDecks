import 'server-only';

import type { Prisma } from '@/generated/prisma/client';
import { computeBoosters } from '@/lib/boosters';
import { limitsForUser } from '@/lib/pro';

/**
 * The packs a player holds right now, with the player's row locked. The stored count only moves
 * when a pack is opened, so it leaves out what the clock has added since. Write back
 * `lastPackRefillAt` together with the new count.
 */
export async function lockBoosterStock(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
  const row = await tx.user.findUnique({
    where: { id: userId },
    select: {
      freeBoosters: true,
      lastPackRefillAt: true,
      subscriptionTier: true,
      subscriptionExpiresAt: true,
    },
  });
  if (!row) return null;
  const { available, lastRefillAt } = computeBoosters(
    row.freeBoosters,
    row.lastPackRefillAt,
    Date.now(),
    limitsForUser(row).freePackCooldownMs,
  );
  return { available, lastPackRefillAt: lastRefillAt };
}
