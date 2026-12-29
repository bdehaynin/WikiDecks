/**
 * lib/server/coin-ledger.ts
 * ---------------------------------------------------------------------------
 * The record of every WikiCoins movement, read for `/admin/coins`. The rows are
 * written by the database itself (trigger on `users.coins`).
 */

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { sameUsername } from '@/lib/username';

const DAY_MS = 86_400_000;
export const COIN_TOTALS_DAYS = 7;
export const COIN_HISTORY_ROWS = 200;

export interface CoinTotal {
  reason: string;
  movements: number;
  received: number;
  paid: number;
}

/** What players received and paid for each reason over the last days, largest first. */
export async function coinTotals(now = new Date()): Promise<CoinTotal[]> {
  const since = new Date(now.getTime() - COIN_TOTALS_DAYS * DAY_MS);
  const rows = await prisma.$queryRaw<
    Array<{ reason: string; movements: bigint; received: bigint; paid: bigint }>
  >(Prisma.sql`
    SELECT reason, COUNT(*) AS movements,
      COALESCE(SUM(delta) FILTER (WHERE delta > 0), 0) AS received,
      COALESCE(-SUM(delta) FILTER (WHERE delta < 0), 0) AS paid
    FROM coin_movements
    WHERE "createdAt" >= ${since} AND reason <> 'opening'
    GROUP BY reason
    ORDER BY SUM(ABS(delta)) DESC
  `);
  return rows.map((row) => ({
    reason: row.reason,
    movements: Number(row.movements),
    received: Number(row.received),
    paid: Number(row.paid),
  }));
}

export async function coinHistory(username: string) {
  const player = await prisma.user.findFirst({
    where: { username: sameUsername(username.trim()), isBot: false, isHouse: false },
    select: { id: true, username: true, coins: true },
  });
  if (!player) return null;
  const movements = await prisma.coinMovement.findMany({
    where: { userId: player.id },
    orderBy: { id: 'desc' },
    take: COIN_HISTORY_ROWS,
    select: { id: true, delta: true, balance: true, reason: true, ref: true, createdAt: true },
  });
  return { player, movements };
}
