/**
 * app/api/packs/free/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/packs/free` — claim a free Starter Folio on a cooldown.
 *
 * FREE players wait 10 minutes between claims, PRO players 3 (see
 * `TIER_LIMITS`). The cooldown is enforced with the same atomic-guard pattern
 * as the coin deduction in the purchase route: the timestamp check and the
 * update are one statement, so two concurrent claims cannot both succeed.
 *
 * The draw reuses `openPack` (the same tested rarity logic as the paid path)
 * with a server-minted seed. Duplicates are skipped without refunds — there
 * was no payment, so there is nothing to refund.
 */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { isProTier, limitsForUser, type SubscriptionTier } from '@/lib/pro';
import { getPack } from '@/lib/packs';
import { openPack } from '@/lib/server/pack-opener';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json(
      { error: 'You must be signed in to claim a free pack.' },
      { status: 401 },
    );
  }

  const pack = getPack('starter-folio');

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        subscriptionTier: true,
        subscriptionExpiresAt: true,
        lastFreePackClaimedAt: true,
      },
    });
    if (!user) {
      return NextResponse.json({ error: 'Account no longer exists.' }, { status: 401 });
    }

    const pro = isProTier(user.subscriptionTier, user.subscriptionExpiresAt);
    const tier: SubscriptionTier = pro ? 'PRO' : 'FREE';
    const cooldownMs = limitsForUser(user).freePackCooldownMs;

    const cutoff = new Date(Date.now() - cooldownMs);
    const lastClaim = user.lastFreePackClaimedAt?.getTime() ?? 0;
    if (lastClaim > cutoff.getTime()) {
      const waitMs = lastClaim + cooldownMs - Date.now();
      return NextResponse.json(
        {
          error: `Free pack on cooldown. Come back in ${Math.ceil(waitMs / 1000)} seconds.`,
          code: 'COOLDOWN',
          nextClaimAt: new Date(lastClaim + cooldownMs).toISOString(),
          tier,
        },
        { status: 429 },
      );
    }

    // Draw first (read-only), then claim + grant atomically. The guard repeats
    // inside the transaction so a race between the check above and the write
    // still only lets one claim through.
    const opening = await openPack(pack.id, randomUUID());
    if (opening.source !== 'database' || opening.cards.length === 0) {
      return NextResponse.json(
        { error: 'The card catalogue is empty. Run `npm run db:seed` first.' },
        { status: 503 },
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      const claimed = await tx.user.updateMany({
        where: {
          id: userId,
          OR: [{ lastFreePackClaimedAt: null }, { lastFreePackClaimedAt: { lte: cutoff } }],
        },
        data: { lastFreePackClaimedAt: new Date() },
      });
      if (claimed.count === 0) {
        return { kind: 'cooldown' as const };
      }

      const granted = await tx.userCard.createMany({
        data: opening.cards.map((card, index) => {
          const variant = opening.variants[index] ?? { isFullArt: false, isShiny: false };
          return {
            userId,
            cardId: card.id,
            isFullArt: variant.isFullArt,
            isShiny: variant.isShiny,
          };
        }),
        skipDuplicates: true,
      });

      return { kind: 'ok' as const, grantedCount: granted.count };
    });

    if (result.kind === 'cooldown') {
      return NextResponse.json(
        { error: 'Free pack on cooldown.', code: 'COOLDOWN', tier },
        { status: 429 },
      );
    }

    return NextResponse.json(
      {
        opening,
        granted: result.grantedCount,
        duplicates: opening.cards.length - result.grantedCount,
        tier,
        cooldownMs,
        nextClaimAt: new Date(Date.now() + cooldownMs).toISOString(),
      },
      { status: 201 },
    );
  } catch (error) {
    console.error('[packs/free] failed:', error);
    return NextResponse.json({ error: 'Could not claim the free pack.' }, { status: 500 });
  }
}
