/**
 * app/api/packs/open-themed/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/packs/open-themed` - open a collection-themed booster.
 *
 * Body: `{ "theme": "science-technology" }`, with an optional Turnstile
 * token after a burst step-up. The theme must come from the permanent
 * catalogue; each dealt card has a precomputed category-graph membership.
 *
 * Pricing is the themed premium (`THEMED_PACK_COST`, above the random
 * 5-card Frontier) in coins, deducted atomically with the same
 * `coins >= cost` guard as the purchase route. Duplicates refund per slot
 * like a normal purchase. Pool too small for a full distinct pack: 409 -
 * recycling near-duplicates would break the "every card belongs" promise
 * less than an empty slot would, but silently shrinking the pack breaks it
 * more, so the route refuses instead.
 *
 * ## Two response shapes
 *
 * By default the route answers once, with every slot, after all cards are
 * built and the purchase is committed. A caller that sends
 * `Accept: application/x-ndjson` gets the same opening as a stream of events
 * instead (see `streamThemedOpening`): the reveal order first, then each card
 * the moment it is complete, then the committed purchase. Requests that fail
 * before any card work starts (auth, guard, coins, pool size) answer with the
 * ordinary JSON error in both modes.
 */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { timedRoute } from '@/lib/server/request-timing';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { guardPackAction } from '@/lib/server/pack-action-guard';
import { ensureCatalogueDerivedData } from '@/lib/server/catalogue-maintenance';
import { createRandom, hashSeed } from '@/lib/packs';
import { finalizePackLineup } from '@/lib/packs/generation';
import {
  CORE_THEMED_PACKS_ON_SALE,
  dealThemeIndexes,
  getThemedPack,
  type ThemedPack,
} from '@/lib/packs/themed';
import { getRotatingPackOnSale, rotatingPacksOnSale } from '@/lib/packs/rotation';
import { openRotatingPack } from '@/lib/server/rotating-pack-opening';
import type { RarityTier } from '@/lib/scoring';
import {
  getThemedSourcePool,
  sampleThemedSourceIndexArticle,
  type ThemedSourcePool,
} from '@/lib/server/catalogue-source-index';
import { ndjsonResponse, wantsEventStream, type StreamEvent } from '@/lib/server/ndjson-stream';
import {
  commitThemedPurchase,
  themedSlot,
  type ThemedPackCard,
} from '@/lib/server/themed-pack-purchase';
import { getOrCreateWikiCards, type ResolvedWikiCard } from '@/lib/server/wiki-card-resolver';
import { toPackDisplayCard } from '@/lib/server/pack-resolver';
import { discoveryTitleSets, flagDiscoveries } from '@/lib/server/pull-discoveries';
import { readBody } from '@/lib/server/read-body';
import { notePlayed } from '@/lib/server/note-played';

export const runtime = 'nodejs';
/** Never cache: this endpoint moves coins. */
export const dynamic = 'force-dynamic';

interface ThemedBody {
  theme?: unknown;
  turnstileToken?: unknown;
  /** Price the shop showed; a rotating pack whose price changed since is refused. */
  expectedCost?: unknown;
}

type ThemedCardRow = ThemedPackCard & { poolSize: number | bigint };

/** An article drawn from the theme's source index, before its card exists. */
interface SampledArticle {
  wikiTitle: string;
  views: number;
  rarity: RarityTier;
}

class ThemePoolTooSmallError extends Error {}

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

function poolTooSmall(theme: ThemedPack, poolSize: number) {
  return {
    error: `Not enough ${theme.name} cards to fill a pack yet. You were not charged.`,
    code: 'THEME_POOL_TOO_SMALL',
    theme: theme.slug,
    poolSize,
  };
}

function toThemedCard(card: ResolvedWikiCard): ThemedPackCard {
  return {
    ...toPackDisplayCard(card),
    customImageUrl: null,
    isSensitive: card.isSensitive,
  };
}

/**
 * Draws distinct articles from the complete themed source index. One seeded
 * stream and one attempt budget for the whole opening, replacements included.
 */
function themedSampler(theme: ThemedPack, seed: string, sourcePool: ThemedSourcePool) {
  const random = createRandom(hashSeed(`themed:${theme.slug}:${seed}`));
  const usedRanks = new Set<string>();
  const usedTitles = new Set<string>();
  const maxAttempts = theme.cardCount * 5;
  let attempts = 0;
  return {
    exhausted: () => attempts >= maxAttempts,
    async draw(count: number): Promise<SampledArticle[]> {
      const drawn: SampledArticle[] = [];
      while (drawn.length < count && attempts < maxAttempts) {
        attempts += 1;
        const article = await sampleThemedSourceIndexArticle(
          theme.slug,
          random,
          usedRanks,
          sourcePool,
        );
        if (!article || usedTitles.has(article.wikiTitle)) continue;
        usedTitles.add(article.wikiTitle);
        drawn.push({ wikiTitle: article.wikiTitle, views: article.views, rarity: article.rarity });
      }
      return drawn;
    },
  };
}

export const POST = timedRoute('pack.open-themed', async (request, timer) => {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to open a themed pack.', 401);
  }

  let body: ThemedBody;
  try {
    body = (await readBody(request)) as ThemedBody;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const slug = typeof body.theme === 'string' ? body.theme : '';
  // The weekly rotating themes are on sale; the broad permanent ones are retired.
  const rotating = getRotatingPackOnSale(slug);
  const theme = rotating ? null : CORE_THEMED_PACKS_ON_SALE ? getThemedPack(slug) : null;
  if (!rotating && !theme) {
    return fail('That theme has left the shop. Refresh the page to see the packs on sale.', 400, {
      code: 'THEME_NOT_ON_SALE',
      available: rotatingPacksOnSale().map((pack) => pack.slug),
    });
  }

  const guard = await guardPackAction({
    userId,
    token: typeof body.turnstileToken === 'string' ? body.turnstileToken : null,
    ip: clientIpFromHeaders(request.headers),
  });
  if (!guard.allowed) return fail(guard.message, guard.status, { code: guard.code });
  timer.mark('guard');

  if (rotating) {
    try {
      return await openRotatingPack(
        userId,
        rotating,
        typeof body.expectedCost === 'number' ? body.expectedCost : null,
      );
    } catch (error) {
      console.error('[packs/open-themed] rotating pack failed:', error);
      return fail('Could not open the themed pack.', 500);
    }
  }
  if (!theme) return fail('That theme is not in the shop this week.', 400);

  const seed = randomUUID();

  try {
    // Repair derived catalogue triggers before drawing the themed pool.
    await ensureCatalogueDerivedData();
    // Each card is drawn only from its primary pack (see themed-pack-taxonomy-v1.md).
    const sourcePool = await getThemedSourcePool(theme.slug);
    let poolSize = Object.values(sourcePool.counts).reduce((sum, count) => sum + (count ?? 0), 0);
    let pool: ThemedPackCard[];

    if (poolSize > 0 && wantsEventStream(request)) {
      return await streamThemedOpening(userId, theme, seed, poolSize, sourcePool);
    }

    if (poolSize > 0) {
      // Sample from the complete themed source index. Only the articles that
      // land in this pack are resolved and materialized as card rows.
      const sampler = themedSampler(theme, seed, sourcePool);
      pool = [];
      while (!sampler.exhausted() && pool.length < theme.cardCount) {
        const candidates = await sampler.draw(theme.cardCount - pool.length);
        // New cards are built together in one batch, with the index's pageviews, instead of
        // one card at a time through the serial Wikipedia queue.
        const resolved = await getOrCreateWikiCards(
          candidates.map((article) => ({ title: article.wikiTitle, views: article.views })),
        );
        for (const result of resolved) {
          if (result.kind === 'ok') pool.push(toThemedCard(result.card));
        }
      }
    } else {
      const matchedRows = await prisma.$queryRaw<ThemedCardRow[]>`
        SELECT
          COUNT(*) OVER()::int AS "poolSize",
          card."id", card."wikiTitle", card."displayTitle", card."snippet", card."extract",
          card."isSensitive", card."imageUrl", card."customImageUrl", card."pageUrl",
          card."rarity", card."atk", card."def", card."pageviews", card."categories"
        FROM "cards" AS card
        WHERE card."primaryThemedPackKey" = ${theme.slug}
        ORDER BY md5(card."id" || ${seed}), card."id"
        LIMIT ${theme.cardCount}
      `;
      poolSize = Number(matchedRows[0]?.poolSize ?? 0);
      pool = matchedRows.map(({ poolSize: _poolSize, ...card }) => card);
    }

    if (poolSize < theme.cardCount || pool.length < theme.cardCount) {
      return fail(poolTooSmall(theme, poolSize).error, 409, {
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

    timer.mark('draw');
    const dealtCards = await flagDiscoveries(userId, ordered.cards);
    const result = await commitThemedPurchase(userId, theme, seed, dealtCards, ordered.variants);
    if (result.kind !== 'ok') {
      return fail('You do not have enough WikiCoins for that pack.', 402, { required: theme.cost });
    }

    await notePlayed(userId);
    const slots = dealtCards.map((card, index) =>
      themedSlot(
        card,
        index,
        ordered.tiers[index] ?? card.rarity,
        ordered.variants[index],
        result.userCardIds[index]!,
      ),
    );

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
});

/**
 * The same opening, delivered card by card in reveal order.
 *
 * Rarities are known from the source index as soon as the articles are drawn,
 * so the reveal order (ascending rarity) and the variants are fixed before any
 * card is built. Events, one JSON object per line:
 *
 *   `lineup`  every slot's rarity and variant, right away
 *   `art`     a slot's artwork URL, as soon as it is known (before the card)
 *   `slot`    a complete card, in slot order, as soon as it and every earlier
 *             slot are ready
 *   `done`    the committed purchase, with the owned-copy id of each slot
 *   `error`   the opening failed; nothing was charged
 *
 * Cards are shown before the purchase is committed, so the work is not tied to
 * the connection (`ndjsonResponse`): closing it does not cancel the purchase.
 * Coins are checked up front and again, atomically, when committing.
 */
async function streamThemedOpening(
  userId: string,
  theme: ThemedPack,
  seed: string,
  poolSize: number,
  sourcePool: ThemedSourcePool,
): Promise<Response> {
  const owner = await prisma.user.findUnique({ where: { id: userId }, select: { coins: true } });
  if ((owner?.coins ?? 0) < theme.cost) {
    return fail('You do not have enough WikiCoins for that pack.', 402, { required: theme.cost });
  }

  const sampler = themedSampler(theme, seed, sourcePool);
  const sampled = await sampler.draw(theme.cardCount);
  if (poolSize < theme.cardCount || sampled.length < theme.cardCount) {
    const body = poolTooSmall(theme, poolSize);
    return fail(body.error, 409, { code: body.code, theme: body.theme, poolSize });
  }

  const lineupRandom = createRandom(hashSeed(`themed:${theme.slug}:${seed}:lineup`));
  const indexes = dealThemeIndexes(
    sampled.length,
    theme.cardCount,
    (i) => sampled[i]?.rarity ?? 'COMMON',
    lineupRandom,
  );
  const drawn = indexes.map((i) => sampled[i]).filter((article) => article !== undefined);
  const ordered = finalizePackLineup(
    drawn,
    drawn.map((article) => article.rarity),
    lineupRandom,
  );
  const articles = [...ordered.cards];
  const variants = ordered.variants;
  // "New" / "World first" markers, keyed by article title because the cards
  // are shown before their rows exist. A failed lookup shows no markers.
  let discovery = await discoveryTitleSets(
    userId,
    articles.map((article) => article.wikiTitle),
  );
  const markDiscovery = (card: ThemedPackCard): ThemedPackCard => {
    if (!discovery.ok || discovery.owned.has(card.wikiTitle)) return card;
    return {
      ...card,
      newToCollection: true,
      ...(discovery.pulled.has(card.wikiTitle) ? {} : { worldFirst: true }),
    };
  };

  return ndjsonResponse(
    async (emit) => {
      emit({
        type: 'lineup',
        theme: theme.slug,
        themeName: theme.name,
        cost: theme.cost,
        slots: articles.map((article, slot) => ({
          slot,
          rarity: article.rarity,
          variant: variants[slot] ?? { isFullArt: false, isShiny: false },
        })),
      });

      const cards: Array<ThemedPackCard | undefined> = articles.map(() => undefined);
      let nextSlot = 0;
      // A card is sent only once every earlier slot has been sent: reveal order.
      const flush = () => {
        while (nextSlot < cards.length && cards[nextSlot]) {
          const card = cards[nextSlot]!;
          emit({ type: 'slot', ...themedSlot(card, nextSlot, card.rarity, variants[nextSlot]) });
          nextSlot += 1;
        }
      };

      let pending = articles.map((_, slot) => slot);
      while (pending.length > 0) {
        const round = pending;
        const results = await getOrCreateWikiCards(
          round.map((slot) => ({
            title: articles[slot]!.wikiTitle,
            views: articles[slot]!.views,
          })),
          {
            onResult: (position, result) => {
              if (result.kind !== 'ok') return;
              cards[round[position]!] = markDiscovery(toThemedCard(result.card));
              flush();
            },
            onArtwork: (position, imageUrl) => {
              const slot = round[position]!;
              emit({
                type: 'art',
                slot,
                imageUrl: resolveCardImage({
                  wikiTitle: articles[slot]!.wikiTitle,
                  customImageUrl: null,
                  imageUrl,
                }).url,
              });
            },
          },
        );
        // An article that could not become a card is replaced by a fresh draw in its slot.
        pending = round.filter((_, position) => results[position]?.kind !== 'ok');
        if (pending.length === 0) break;
        const replacements = await sampler.draw(pending.length);
        if (replacements.length < pending.length) throw new ThemePoolTooSmallError();
        pending.forEach((slot, n) => {
          articles[slot] = replacements[n]!;
        });
        const more = await discoveryTitleSets(
          userId,
          replacements.map((article) => article.wikiTitle),
        );
        discovery = {
          ok: discovery.ok && more.ok,
          owned: new Set([...discovery.owned, ...more.owned]),
          pulled: new Set([...discovery.pulled, ...more.pulled]),
        };
      }

      const dealt = cards as ThemedPackCard[];
      const result = await commitThemedPurchase(userId, theme, seed, dealt, variants);
      if (result.kind !== 'ok') {
        emit({
          type: 'error',
          status: 402,
          error: 'You do not have enough WikiCoins for that pack.',
          required: theme.cost,
        });
        return;
      }
      await notePlayed(userId);
      emit({
        type: 'done',
        purchaseId: result.purchaseId,
        theme: theme.slug,
        themeName: theme.name,
        cost: theme.cost,
        refundedCoins: result.refundedCoins,
        coinsRemaining: result.coinsRemaining,
        purchasedAt: result.purchasedAt,
        userCardIds: result.userCardIds,
      });
    },
    (error): StreamEvent => {
      if (error instanceof ThemePoolTooSmallError) {
        return { type: 'error', status: 409, ...poolTooSmall(theme, poolSize) };
      }
      console.error('[packs/open-themed] stream failed:', error);
      return { type: 'error', status: 500, error: 'Could not open the themed pack.' };
    },
  );
}
