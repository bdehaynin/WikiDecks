/**
 * app/api/packs/open-themed/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/packs/open-themed` - open a collection-themed booster.
 *
 * Body: `{ "theme": "science-technology" }`, with an optional Turnstile
 * token after a burst step-up. The theme must come from the permanent
 * catalogue; each dealt card has a precomputed category-graph membership.
 *
 * Pricing is configured by `THEMED_PACK_COST` in coins, deducted atomically
 * with the same `coins >= cost` guard as the purchase route. Duplicates refund per slot
 * like a normal purchase. Pool too small for a full distinct pack: 409 -
 * recycling near-duplicates would break the "every card belongs" promise
 * less than an empty slot would, but silently shrinking the pack breaks it
 * more, so the route refuses instead.
 */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { planPackCopies } from '@/lib/server/pack-copies';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { guardPackAction } from '@/lib/server/pack-action-guard';
import { ensureCatalogueDerivedData } from '@/lib/server/catalogue-maintenance';
import { createRandom, hashSeed } from '@/lib/packs';
import { finalizePackLineup } from '@/lib/packs/generation';
import { dealThemeIndexes, getThemedPack, THEMED_PACKS } from '@/lib/packs/themed';
import { computePower, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import {
  getThemedSourceIndexCounts,
  sampleThemedSourceIndexArticle,
  type ThemedSourceIndexArticle,
} from '@/lib/server/catalogue-source-index';
import { materializeSourceCards } from '@/lib/server/source-card-materializer';
import { toPackDisplayCard } from '@/lib/server/pack-resolver';
import { WikipediaBudgetExceededError } from '@/lib/wikipedia';

export const runtime = 'nodejs';
/** Never cache: this endpoint moves coins. */
export const dynamic = 'force-dynamic';

interface ThemedBody {
  theme?: unknown;
  turnstileToken?: unknown;
}

type ThemedCardRow = {
  poolSize: number | bigint;
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  isSensitive: boolean;
  imageUrl: string | null;
  customImageUrl: string | null;
  pageUrl: string | null;
  rarity: RarityTier;
  atk: number;
  def: number;
  pageviews: number;
  categories: string[];
};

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

  const guard = await guardPackAction({
    userId,
    token: typeof body.turnstileToken === 'string' ? body.turnstileToken : null,
    ip: clientIpFromHeaders(request.headers),
  });
  if (!guard.allowed) return fail(guard.message, guard.status, { code: guard.code });

  const seed = randomUUID();

  try {
    // Repair derived catalogue triggers before drawing the themed pool.
    await ensureCatalogueDerivedData();
    const taxonomy = await prisma.themedPackTaxonomyState.findUnique({
      where: { id: 1 },
      select: { activeVersion: true },
    });
    const sourceCounts = await getThemedSourceIndexCounts(theme.slug);
    let poolSize = Object.values(sourceCounts).reduce((sum, count) => sum + (count ?? 0), 0);
    let pool: Array<Omit<ThemedCardRow, 'poolSize'>>;

    if (poolSize > 0) {
      // Sample from the complete themed source index. Only the articles that
      // land in this pack are resolved and materialized as card rows.
      const random = createRandom(hashSeed(`themed:${theme.slug}:${seed}`));
      const usedRanks = new Set<string>();
      const usedTitles = new Set<string>();
      const usedCardIds = new Set<string>();
      pool = [];
      let candidateAttempts = 0;
      const hydrationDeadline = Date.now() + 20_000;
      while (candidateAttempts < theme.cardCount * 5 && pool.length < theme.cardCount) {
        const candidates: ThemedSourceIndexArticle[] = [];
        while (
          candidates.length < theme.cardCount - pool.length &&
          candidateAttempts < theme.cardCount * 5
        ) {
          candidateAttempts += 1;
          const article = await sampleThemedSourceIndexArticle(theme.slug, random, usedRanks);
          if (!article || usedTitles.has(article.wikiTitle)) continue;
          usedTitles.add(article.wikiTitle);
          candidates.push(article);
        }
        const resolved = await materializeSourceCards(candidates, { deadline: hydrationDeadline });
        const resolvedIds = resolved.flatMap((result) =>
          result?.kind === 'ok' ? [result.card.id] : [],
        );
        const matchingRows = resolvedIds.length
          ? await prisma.card.findMany({
              where: {
                id: { in: resolvedIds },
                themedPackKeys: { has: theme.slug },
                themeAssignmentVersion: taxonomy?.activeVersion ?? null,
              },
              select: { id: true },
            })
          : [];
        const matchingIds = new Set(matchingRows.map((row) => row.id));
        for (const result of resolved) {
          if (
            result?.kind === 'ok' &&
            matchingIds.has(result.card.id) &&
            !usedCardIds.has(result.card.id)
          ) {
            usedCardIds.add(result.card.id);
            pool.push({
              ...toPackDisplayCard(result.card),
              customImageUrl: null,
              isSensitive: result.card.isSensitive,
            });
          }
        }
      }
      if (Date.now() >= hydrationDeadline) throw new WikipediaBudgetExceededError();
    } else {
      const matchedRows = await prisma.$queryRaw<ThemedCardRow[]>`
        SELECT
          COUNT(*) OVER()::int AS "poolSize",
          card."id", card."wikiTitle", card."displayTitle", card."snippet",
          card."isSensitive", card."imageUrl", card."customImageUrl", card."pageUrl",
          card."rarity", card."atk", card."def", card."pageviews", card."categories"
        FROM "cards" AS card
        WHERE card."themedPackKeys" @> ARRAY[${theme.slug}]::text[]
          AND card."themeAssignmentVersion" = ${taxonomy?.activeVersion ?? null}
        ORDER BY md5(card."id" || ${seed}), card."id"
        LIMIT ${theme.cardCount}
      `;
      poolSize = Number(matchedRows[0]?.poolSize ?? 0);
      pool = matchedRows.map(({ poolSize: _poolSize, ...card }) => card);
    }

    if (poolSize < theme.cardCount || pool.length < theme.cardCount) {
      return fail(`The ${theme.name} collection could not supply a full pack yet.`, 409, {
        code: 'THEME_POOL_TOO_SMALL',
        theme: theme.slug,
        poolSize,
      });
    }

    // Uniform seeded draw, ascending reveal, variants pre-sort - the same
    // finalizer every other pack uses.
    const random = createRandom(hashSeed(`themed:${theme.slug}:${seed}:lineup`));
    const indexes = dealThemeIndexes(
      pool.length,
      theme.cardCount,
      (i) => pool[i]?.rarity ?? 'COMMON',
      random,
    );
    const drawn = indexes.map((i) => pool[i]).filter((card) => card !== undefined);
    const tiers = drawn.map((card) => card.rarity);
    const ordered = finalizePackLineup(drawn, tiers, random);

    const copyPlan = planPackCopies(userId, ordered.cards, ordered.variants);
    const result = await prisma.$transaction(async (tx) => {
      const debited = await tx.user.updateMany({
        where: { id: userId, coins: { gte: theme.cost } },
        data: { coins: { decrement: theme.cost } },
      });
      if (debited.count === 0) return { kind: 'insufficient' as const };

      // Grant every drawn card as its own instance - duplicates are real
      // copies, one row each with its rolled treatment. No refunds: the
      // player paid for `cardCount` cards and receives `cardCount` rows.
      await tx.userCard.createMany({ data: copyPlan.data });

      const purchase = await tx.packPurchase.create({
        data: {
          userId,
          packId: `themed:${theme.slug}`,
          seed,
          cost: theme.cost,
          refunded: 0,
          cards: {
            create: ordered.cards.map((card, index) => ({ cardId: card.id, slot: index })),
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
        refundedCoins: 0,
        coinsRemaining: after?.coins ?? 0,
      };
    });

    if (result.kind === 'insufficient') {
      return fail('You do not have enough WikiCoins for that pack.', 402, { required: theme.cost });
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
          userCardId: copyPlan.cards[index]!.userCardId,
          id: card.id,
          wikiTitle: card.wikiTitle,
          displayTitle: card.displayTitle,
          snippet: card.snippet,
          isSensitive: card.isSensitive,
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
    if (error instanceof WikipediaBudgetExceededError) {
      return fail('Wikipedia is taking too long. Please try again; no WikiCoins were spent.', 503, {
        code: 'WIKIPEDIA_TIMEOUT',
      });
    }
    console.error('[packs/open-themed] failed:', error);
    return fail('Could not open the themed pack.', 500);
  }
}
