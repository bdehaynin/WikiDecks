/**
 * lib/server/rotating-pack-opening.ts
 * ---------------------------------------------------------------------------
 * Opening one weekly rotating themed booster (`lib/packs/rotation.ts`).
 *
 * A rotating theme draws only from cards that already exist, so the whole
 * opening is a few indexed reads and one transaction: no Wikipedia work, no
 * streamed reveal. The client's
 * progressive opener accepts this one-piece JSON answer as is.
 */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { prisma } from '@/lib/prisma';
import { createRandom, hashSeed } from '@/lib/packs';
import { finalizePackLineup } from '@/lib/packs/generation';
import {
  firstPackCost,
  getRotatingThemeDefinition,
  planRotatingLineup,
  ROTATING_PACK_GUARANTEE,
} from '@/lib/packs/rotation';
import type { ThemedPack } from '@/lib/packs/themed';
import { notePlayed } from './note-played';
import { flagDiscoveries } from './pull-discoveries';
import {
  drawRotatingThemeCards,
  hasOpenedTheme,
  rotatingThemeCounts,
  superRarePityDue,
} from './rotating-themes';
import { commitThemedPurchase, themedSlot } from './themed-pack-purchase';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function openRotatingPack(
  userId: string,
  pack: ThemedPack,
  expectedCost: number | null,
): Promise<NextResponse> {
  const theme = getRotatingThemeDefinition(pack.slug);
  if (!theme) return fail('Unknown theme.', 400);

  // A player's first pack of each theme costs half. The transaction below
  // decides for sure; this read only sets the price to check and quote.
  const halfPrice = firstPackCost(pack.cost);
  const firstPack = !(await hasOpenedTheme(userId, pack.slug));
  const price = firstPack ? halfPrice : pack.cost;
  const priceChanged = (cost: number) =>
    fail(
      `The ${pack.name} pack now costs ${cost} WikiCoins. Refresh the page to see the new price.`,
      409,
      { code: 'PRICE_CHANGED', theme: pack.slug, cost },
    );

  // The shop may have shown last week's price (the featured week ended meanwhile),
  // or the half price of a first pack the player has since opened elsewhere.
  if (expectedCost !== null && expectedCost !== price) return priceChanged(price);

  const owner = await prisma.user.findUnique({ where: { id: userId }, select: { coins: true } });
  if ((owner?.coins ?? 0) < price) {
    return fail('You do not have enough WikiCoins for that pack.', 402, { required: price });
  }

  // The daily cron builds the list; a visitor never waits on a rebuild. A
  // theme not built yet has no cards and answers THEME_POOL_TOO_SMALL below.
  const [counts, pity] = await Promise.all([
    rotatingThemeCounts(theme.slug),
    superRarePityDue(userId, theme.slug),
  ]);

  const seed = randomUUID();
  const random = createRandom(hashSeed(`rotating:${theme.slug}:${seed}`));
  const plan = planRotatingLineup({
    counts,
    cardCount: pack.cardCount,
    guarantee: pack.guarantee ?? ROTATING_PACK_GUARANTEE,
    pity,
    random,
  });
  const cards = plan ? await drawRotatingThemeCards(theme.slug, plan.tiers, seed, userId) : null;
  if (!plan || !cards) {
    return fail(`Not enough ${pack.name} cards to fill a pack yet. You were not charged.`, 409, {
      code: 'THEME_POOL_TOO_SMALL',
      theme: theme.slug,
    });
  }

  const ordered = finalizePackLineup(cards, plan.tiers, random);
  // "New" / "World first" markers: read before the purchase makes every card owned and pulled.
  const dealtCards = await flagDiscoveries(userId, ordered.cards);
  const result = await commitThemedPurchase(
    userId,
    { slug: pack.slug, cost: pack.cost, firstPackCost: halfPrice },
    seed,
    dealtCards,
    ordered.variants,
    price,
  );
  if (result.kind === 'price_changed') return priceChanged(result.cost);
  if (result.kind === 'insufficient') {
    return fail('You do not have enough WikiCoins for that pack.', 402, { required: result.cost });
  }
  await notePlayed(userId);

  return NextResponse.json(
    {
      purchaseId: result.purchaseId,
      theme: pack.slug,
      themeName: pack.name,
      cost: result.cost,
      firstPackDiscount: result.cost < pack.cost,
      featured: pack.featured === true,
      pityApplied: plan.pityApplied,
      refundedCoins: result.refundedCoins,
      coinsRemaining: result.coinsRemaining,
      slots: dealtCards.map((card, index) =>
        themedSlot(
          card,
          index,
          ordered.tiers[index] ?? card.rarity,
          ordered.variants[index],
          result.userCardIds[index]!,
        ),
      ),
      purchasedAt: result.purchasedAt,
    },
    { status: 201 },
  );
}
