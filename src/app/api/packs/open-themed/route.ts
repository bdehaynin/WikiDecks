/**
 * app/api/packs/open-themed/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/packs/open-themed` — open a collection-themed booster.
 *
 * Body: `{ "theme": "quantum-physics", "turnstileToken": "…" }`. The theme
 * must come from the `THEMED_PACKS` catalogue; every dealt card carries the
 * theme's Wikipedia category (`matchesTheme`), so the pool — not the odds —
 * is the loot table. Uniform within the theme, 5 cards ascending, variants
 * rolled per pull like every other pack.
 *
 * Pricing is the themed premium (`THEMED_PACK_COST`, above the random
 * 5-card Frontier) in coins, deducted atomically with the same
 * `coins >= cost` guard as the purchase route. Duplicates refund per slot
 * like a normal purchase. Pool too small for a full distinct pack: 409 —
 * recycling near-duplicates would break the "every card belongs" promise
 * less than an empty slot would, but silently shrinking the pack breaks it
 * more, so the route refuses instead.
 */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { verifyTurnstileToken } from '@/lib/turnstile';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { createRandom, hashSeed } from '@/lib/packs';
import { finalizePackLineup } from '@/lib/packs/generation';
import { dealThemeIndexes, filterThemePool, getThemedPack, THEMED_PACKS } from '@/lib/packs/themed';
import { computePower, RARITY_LABELS, RARITY_SLUGS } from '@/lib/scoring';

export const runtime = 'nodejs';
/** Never cache: this endpoint moves coins. */
export const dynamic = 'force-dynamic';

interface ThemedBody {
  theme?: unknown;
  turnstileToken?: unknown;
}

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to open a themed pack.', 401);
  }

  let body: ThemedBody;
  try {
    body = (await request.json()) as ThemedBody;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const slug = typeof body.theme === 'string' ? body.theme : '';
  const theme = getThemedPack(slug);
  if (!theme) {
    return fail('Unknown theme.', 400, { available: THEMED_PACKS.map((pack) => pack.slug) });
  }

  const turnstileToken = typeof body.turnstileToken === 'string' ? body.turnstileToken : '';
  if (!turnstileToken) {
    return fail('Bot verification is required to open a pack.', 400, {
      code: 'TURNSTILE_REQUIRED',
    });
  }
  const turnstile = await verifyTurnstileToken(
    turnstileToken,
    clientIpFromHeaders(request.headers),
  );
  if (!turnstile.ok) {
    return fail('Bot verification failed. Complete the challenge and try again.', 403, {
      code: 'TURNSTILE_FAILED',
    });
  }

  const seed = randomUUID();

  try {
    const catalogue = await prisma.card.findMany({
      select: {
        id: true,
        wikiTitle: true,
        displayTitle: true,
        snippet: true,
        imageUrl: true,
        customImageUrl: true,
        pageUrl: true,
        rarity: true,
        atk: true,
        def: true,
        pageviews: true,
        categories: true,
      },
    });
    const pool = filterThemePool(catalogue, theme);
    if (pool.length < theme.cardCount) {
      return fail(
        `The ${theme.name} collection only holds ${pool.length} cards — come back after the catalogue grows.`,
        409,
        { code: 'THEME_POOL_TOO_SMALL', theme: theme.slug, poolSize: pool.length },
      );
    }

    // Uniform seeded draw, ascending reveal, variants pre-sort — the same
    // finalizer every other pack uses.
    const random = createRandom(hashSeed(`themed:${theme.slug}:${seed}`));
    const indexes = dealThemeIndexes(
      pool.length,
      theme.cardCount,
      (i) => pool[i]?.rarity ?? 'COMMON',
      random,
    );
    const drawn = indexes.map((i) => pool[i]).filter((card) => card !== undefined);
    const tiers = drawn.map((card) => card.rarity);
    const ordered = finalizePackLineup(drawn, tiers, random);

    const result = await prisma.$transaction(async (tx) => {
      const debited = await tx.user.updateMany({
        where: { id: userId, coins: { gte: theme.cost } },
        data: { coins: { decrement: theme.cost } },
      });
      if (debited.count === 0) return { kind: 'insufficient' as const };

      const owned = await tx.userCard.findMany({
        where: { userId, cardId: { in: ordered.cards.map((card) => card.id) } },
        select: { cardId: true },
      });
      const ownedIds = new Set(owned.map((row) => row.cardId));
      const grantable = ordered.cards.filter((card) => !ownedIds.has(card.id));

      const duplicateCount = ordered.cards.length - grantable.length;
      const perCardRefund = Math.floor(theme.cost / theme.cardCount);
      const refundedCoins = duplicateCount * perCardRefund;

      if (grantable.length > 0) {
        const variantById = new Map(
          ordered.cards.map((card, index) => [card.id, ordered.variants[index]]),
        );
        await tx.userCard.createMany({
          data: grantable.map((card) => {
            const variant = variantById.get(card.id) ?? { isFullArt: false, isShiny: false };
            return {
              userId,
              cardId: card.id,
              isFullArt: variant.isFullArt,
              isShiny: variant.isShiny,
            };
          }),
          skipDuplicates: true,
        });
      }

      if (refundedCoins > 0) {
        await tx.user.update({
          where: { id: userId },
          data: { coins: { increment: refundedCoins } },
        });
      }

      const purchase = await tx.packPurchase.create({
        data: {
          userId,
          packId: `themed:${theme.slug}`,
          seed,
          cost: theme.cost,
          refunded: refundedCoins,
          cards: {
            create: grantable.map((card, index) => ({ cardId: card.id, slot: index })),
          },
        },
        select: { id: true, createdAt: true },
      });

      const after = await tx.user.findUnique({
        where: { id: userId },
        select: { coins: true },
      });

      return {
        kind: 'ok' as const,
        purchaseId: purchase.id,
        purchasedAt: purchase.createdAt,
        refundedCoins,
        coinsRemaining: after?.coins ?? 0,
      };
    });

    if (result.kind === 'insufficient') {
      return fail('You do not have enough coins for that pack.', 402, { required: theme.cost });
    }

    const slots = ordered.cards.map((card, index) => {
      const art = resolveCardImage({
        wikiTitle: card.wikiTitle,
        customImageUrl: card.customImageUrl,
        imageUrl: card.imageUrl,
      });
      return {
        slot: index,
        rarity: ordered.tiers[index] ?? card.rarity,
        variant: ordered.variants[index] ?? { isFullArt: false, isShiny: false },
        card: {
          id: card.id,
          wikiTitle: card.wikiTitle,
          displayTitle: card.displayTitle,
          snippet: card.snippet,
          imageUrl: art.url,
          pageUrl:
            card.pageUrl ?? `https://en.wikipedia.org/wiki/${card.wikiTitle.replace(/ /g, '_')}`,
          rarity: card.rarity,
          rarityLabel: RARITY_LABELS[card.rarity],
          raritySlug: RARITY_SLUGS[card.rarity],
          atk: card.atk,
          def: card.def,
          power: computePower(card.atk, card.def, card.rarity),
          pageviews: card.pageviews,
          categories: card.categories,
          variant: ordered.variants[index] ?? { isFullArt: false, isShiny: false },
        },
      };
    });

    return NextResponse.json(
      {
        purchaseId: result.purchaseId,
        theme: theme.slug,
        themeName: theme.name,
        cost: theme.cost,
        refundedCoins: result.refundedCoins,
        coinsRemaining: result.coinsRemaining,
        slots,
        purchasedAt: result.purchasedAt,
      },
      { status: 201 },
    );
  } catch (error) {
    console.error('[packs/open-themed] failed:', error);
    return fail('Could not open the themed pack.', 500);
  }
}
