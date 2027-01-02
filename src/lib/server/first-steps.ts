/**
 * lib/server/first-steps.ts
 * ---------------------------------------------------------------------------
 * Guided first steps: progress read from the player's own records, and
 * claims written with a guard on the stored claim list, so a step pays
 * exactly once even from two tabs.
 */

import 'server-only';

import {
  buildFirstStepsView,
  planFirstStepClaim,
  type FirstStepId,
  type FirstStepsProgress,
  type FirstStepsView,
} from '@/lib/first-steps';
import { coinReason } from '@/lib/coin-ledger';
import { botsEnabledFlag } from '@/lib/bots';
import { prisma } from '@/lib/prisma';
import type { Prisma } from '@/generated/prisma/client';
import { steadyTransaction } from '@/lib/server/steady-transaction';

type Db = Pick<Prisma.TransactionClient, 'userCard' | 'guildMember' | 'playerActivity'>;

export async function readFirstStepsProgress(db: Db, userId: string): Promise<FirstStepsProgress> {
  const [card, favorite, seat, win] = await Promise.all([
    db.userCard.findFirst({ where: { userId }, select: { id: true } }),
    db.userCard.findFirst({ where: { userId, isFavorite: true }, select: { id: true } }),
    db.guildMember.findUnique({ where: { userId }, select: { id: true } }),
    // Old group battles left a row for everyone who took part, and they do not count.
    db.playerActivity.findFirst({
      where: { userId, kind: 'BATTLE', NOT: { sourceKey: { startsWith: 'group:' } } },
      select: { id: true },
    }),
  ]);
  return {
    open_pack: card !== null,
    favorite_card: favorite !== null,
    join_guild: seat !== null,
    win_battle: win !== null,
  };
}

const userSelect = {
  createdAt: true,
  firstStepsClaimed: true,
  firstStepsDismissedAt: true,
} as const;

export async function getFirstSteps(
  userId: string,
  now: Date = new Date(),
): Promise<FirstStepsView | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: userSelect });
  if (!user) return null;
  const view = buildFirstStepsView({
    progress: await readFirstStepsProgress(prisma, userId),
    claimed: user.firstStepsClaimed,
    dismissed: user.firstStepsDismissedAt !== null,
    createdAt: user.createdAt,
    now,
  });
  return { ...view, quickMatch: botsEnabledFlag(process.env.BOTS_ENABLED) };
}

export type FirstStepClaimResult =
  | { ok: false; code: 'NOT_FOUND' | 'NOT_DONE' | 'ALREADY_CLAIMED' | 'NOT_NEWCOMER' }
  | { ok: true; reward: number; coins: number; view: FirstStepsView };

export async function claimFirstStep(
  userId: string,
  step: FirstStepId,
  now: Date = new Date(),
): Promise<FirstStepClaimResult> {
  return steadyTransaction(async (tx) => {
    // The last two steps claimed together would each miss the other, and the bonus with it.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id: userId }, select: userSelect });
    if (!user) return { ok: false, code: 'NOT_FOUND' } as const;
    const progress = await readFirstStepsProgress(tx, userId);
    const plan = planFirstStepClaim(step, {
      progress,
      claimed: user.firstStepsClaimed,
      createdAt: user.createdAt,
      now,
    });
    if (!plan.ok) return { ok: false, code: plan.reason } as const;
    // Only a row that has not recorded this step yet may pay it.
    const written = await tx.user.updateMany({
      where: { id: userId, NOT: { firstStepsClaimed: { has: step } } },
      data: {
        firstStepsClaimed: { push: plan.claims },
        coins: { increment: plan.coins },
        coinReason: coinReason('first_steps', step),
      },
    });
    if (written.count !== 1) return { ok: false, code: 'ALREADY_CLAIMED' } as const;
    const after = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { ...userSelect, coins: true },
    });
    return {
      ok: true,
      reward: plan.coins,
      coins: after.coins,
      view: buildFirstStepsView({
        progress,
        claimed: after.firstStepsClaimed,
        dismissed: after.firstStepsDismissedAt !== null,
        createdAt: after.createdAt,
        now,
      }),
    } as const;
  });
}

/** Hide the checklist for good. Unclaimed rewards stay unclaimed. */
export async function dismissFirstSteps(userId: string, now: Date = new Date()): Promise<void> {
  await prisma.user.updateMany({
    where: { id: userId, firstStepsDismissedAt: null },
    data: { firstStepsDismissedAt: now },
  });
}
