/**
 * app/api/packs/pro-daily/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/packs/pro-daily` — the daily PRO pack: 15 high-rarity cards,
 * claimable once every 24 hours by players with a live PRO subscription.
 *
 * ## Gating
 *
 * Lapsed subscriptions do not pass: `isProTier` requires a live period, so a
 * player whose PRO expired yesterday gets a 403 with an upgrade hint, not
 * cards. The 24-hour window is enforced with the same atomic-guard pattern as
 * the free-pack cooldown — check and timestamp update in one statement.
 *
 * ## The draw
 *
 * Three Encyclopedic Vault openings (the highest-tilted pack) are flattened
 * and the first 15 distinct cards granted. Duplicates of owned cards are
 * skipped silently: unlike the paid route there is no per-slot refund to pay
 * out, because nothing was charged.
 */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { isProTier, PRO_DAILY_WINDOW_MS, TIER_LIMITS } from '@/lib/pro';
import { getPack, type PackOpening } from '@/lib/packs';
import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { openPack } from '@/lib/server/pack-opener';
import type { DisplayCard } from '@/lib/card-types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PACK_SIZE = TIER_LIMITS.PRO.proDailyPackSize;

export async function POST() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json(
      { error: 'You must be signed in to claim the daily PRO pack.' },
      { status: 401 },
    );
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        subscriptionTier: true,
        subscriptionExpiresAt: true,
        dailyProPackClaimedAt: true,
      },
    });
    if (!user) {
      return NextResponse.json({ error: 'Account no longer exists.' }, { status: 401 });
    }

    if (!isProTier(user.subscriptionTier, user.subscriptionExpiresAt)) {
      return NextResponse.json(
        {
          error: 'The daily pack is a WikiDecks PRO perk.',
          code: 'PRO_REQUIRED',
          upgradeUrl: '/pro',
        },
        { status: 403 },
      );
    }

    const cutoff = new Date(Date.now() - PRO_DAILY_WINDOW_MS);
    const lastClaim = user.dailyProPackClaimedAt?.getTime() ?? 0;
    if (lastClaim > cutoff.getTime()) {
      return NextResponse.json(
        {
          error: 'Daily PRO pack already claimed. Come back tomorrow.',
          code: 'COOLDOWN',
          nextClaimAt: new Date(lastClaim + PRO_DAILY_WINDOW_MS).toISOString(),
        },
        { status: 429 },
      );
    }

    const vault = getPack('encyclopedic-vault');
    const openings = await Promise.all([
      openPack(vault.id, randomUUID()),
      openPack(vault.id, randomUUID()),
      openPack(vault.id, randomUUID()),
    ]);

    if (openings.some((opening) => opening.source !== 'database')) {
      return NextResponse.json(
        { error: 'The card catalogue is empty. Run `npm run db:seed` first.' },
        { status: 503 },
      );
    }

    // Flatten the three openings, keeping first-seen order, capped at 15 —
    // then reveal ascending, like every other pack. Variants ride along
    // from their source openings (rolled at open time), not re-rolled.
    const seen = new Set<string>();
    const picked: DisplayCard[] = [];
    const deliveredRarities: PackOpening['deliveredRarities'] = [];
    const pickedVariants: PackOpening['variants'] = [];
    for (const opening of openings) {
      opening.cards.forEach((card, index) => {
        if (picked.length >= PACK_SIZE || seen.has(card.id)) return;
        seen.add(card.id);
        picked.push(card);
        deliveredRarities.push(opening.deliveredRarities[index] ?? card.rarity);
        pickedVariants.push(opening.variants[index] ?? { isFullArt: false, isShiny: false });
      });
    }
    const order = picked.map((_, index) => index);
    order.sort((a, b) => {
      const byTier =
        RARITY_TIERS.indexOf(deliveredRarities[a] as RarityTier) -
        RARITY_TIERS.indexOf(deliveredRarities[b] as RarityTier);
      return byTier !== 0 ? byTier : a - b;
    });
    const ordered = {
      cards: order.map((index) => picked[index] as DisplayCard),
      tiers: order.map((index) => deliveredRarities[index] as RarityTier),
      variants: order.map((index) => pickedVariants[index] as PackOpening['variants'][number]),
    };
    const result = await prisma.$transaction(async (tx) => {
      const claimed = await tx.user.updateMany({
        where: {
          id: userId,
          OR: [{ dailyProPackClaimedAt: null }, { dailyProPackClaimedAt: { lte: cutoff } }],
        },
        data: { dailyProPackClaimedAt: new Date() },
      });
      if (claimed.count === 0) {
        return { kind: 'cooldown' as const };
      }

      const granted = await tx.userCard.createMany({
        data: ordered.cards.map((card, index) => {
          const variant = ordered.variants[index] ?? { isFullArt: false, isShiny: false };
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
        { error: 'Daily PRO pack already claimed.', code: 'COOLDOWN' },
        { status: 429 },
      );
    }

    const seed = `pro-daily-${Date.now().toString(36)}`;
    const opening: PackOpening = {
      pack: vault,
      seed,
      cards: ordered.cards,
      deliveredRarities: ordered.tiers,
      requestedRarities: [...ordered.tiers],
      variants: ordered.variants,
      downgraded: false,
      source: 'database',
      notice: null,
    };

    return NextResponse.json(
      {
        opening,
        granted: result.grantedCount,
        duplicates: ordered.cards.length - result.grantedCount,
        nextClaimAt: new Date(Date.now() + PRO_DAILY_WINDOW_MS).toISOString(),
      },
      { status: 201 },
    );
  } catch (error) {
    console.error('[packs/pro-daily] failed:', error);
    return NextResponse.json({ error: 'Could not claim the daily PRO pack.' }, { status: 500 });
  }
}
