import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { coinReason } from '@/lib/coin-ledger';
import { timedRoute } from '@/lib/server/request-timing';
import { z } from 'zod';

import { getCurrentUserId } from '@/lib/auth/session';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { createRandom, hashSeed } from '@/lib/packs';
import { finalizePackLineup } from '@/lib/packs/generation';
import {
  getMonthlyEditions,
  getMonthlyEdition,
  MONTHLY_PACK_CARD_COUNT,
  MONTHLY_PACK_COST,
} from '@/lib/packs/monthly';
import { computePower, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { guardPackAction } from '@/lib/server/pack-action-guard';
import { markFirstPulls, planPackCopies } from '@/lib/server/pack-copies';
import { COUNT_OPENED_PACK } from '@/lib/pack-unlock';
import { flagDiscoveries } from '@/lib/server/pull-discoveries';
import { discoveryFields } from '@/lib/discoveries';
import { toPackDisplayCard } from '@/lib/server/pack-resolver';
import { getMonthlyPackTitles } from '@/lib/server/monthly-pack-source';
import { getOrCreateWikiCards } from '@/lib/server/wiki-card-resolver';
import { normalizeTitle, WikipediaBudgetExceededError } from '@/lib/wikipedia';
import { readBody } from '@/lib/server/read-body';
import { notePlayed } from '@/lib/server/note-played';
import { steadyTransaction } from '@/lib/server/steady-transaction';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  turnstileToken: z.string().optional(),
});

function fail(error: string, status: number, code?: string) {
  return NextResponse.json({ error, ...(code ? { code } : {}) }, { status });
}

export async function GET() {
  return NextResponse.json({
    editions: getMonthlyEditions(),
    cardCount: MONTHLY_PACK_CARD_COUNT,
    cost: MONTHLY_PACK_COST,
  });
}

/** Candidates built per round: the pack size plus a margin for sensitive or missing pages. */
const MONTHLY_RESOLVE_BATCH = 8;

/**
 * Packs one server prepares at a time. Each needs about four seconds of the
 * single Wikipedia queue, whose work is given up after 25: past this many,
 * players waited minutes and most of them got an error.
 */
const MONTHLY_MAX_AT_ONCE = 5;
let preparing = 0;

const busy = () =>
  fail(
    'Many players are opening monthly boosters right now. You were not charged: try again in a minute.',
    503,
    'MONTHLY_BUSY',
  );

export const POST = timedRoute('pack.monthly', async (request, timer) => {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Sign in to open a monthly booster.', 401);

  const parsed = bodySchema.safeParse(await readBody(request).catch(() => null));
  if (!parsed.success) return fail('Choose a valid monthly edition.', 400);
  const edition = getMonthlyEdition(parsed.data.month);
  if (!edition) return fail('That monthly edition is no longer available.', 404, 'EDITION_EXPIRED');

  if (preparing >= MONTHLY_MAX_AT_ONCE) return busy();

  preparing += 1;
  try {
    const guard = await guardPackAction({
      userId,
      token: parsed.data.turnstileToken ?? null,
      ip: clientIpFromHeaders(request.headers),
    });
    if (!guard.allowed) return fail(guard.message, guard.status, guard.code);
    timer.mark('guard');

    const seed = randomUUID();
    const random = createRandom(hashSeed(`monthly:${edition.month}:${seed}`));
    const titles = await getMonthlyPackTitles(edition, random);
    if (titles.length < MONTHLY_PACK_CARD_COUNT) {
      return fail(
        'This edition does not have enough eligible new articles yet.',
        409,
        'EDITION_TOO_SMALL',
      );
    }

    const shuffled = [...titles];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const target = Math.floor(random() * (index + 1));
      [shuffled[index], shuffled[target]] = [shuffled[target]!, shuffled[index]!];
    }

    const cards: ReturnType<typeof toPackDisplayCard>[] = [];
    const seen = new Set<string>();
    // Build only a few more cards than the pack needs, together in one batch; before, 20
    // articles were built one at a time to fill 5 slots. Still at most 80 candidates.
    for (let batchStart = 0; batchStart < 80; batchStart += MONTHLY_RESOLVE_BATCH) {
      if (cards.length >= MONTHLY_PACK_CARD_COUNT) break;
      const batch = shuffled.slice(batchStart, batchStart + MONTHLY_RESOLVE_BATCH);
      if (batch.length === 0) break;
      const resolved = await getOrCreateWikiCards(batch.map((title) => ({ title })));
      for (const [index, result] of resolved.entries()) {
        if (result.kind !== 'ok' || result.card.isSensitive || seen.has(result.card.id)) continue;
        // A redirect created this month resolves to an older article; that card
        // is not new to the month, so leave it out.
        if (normalizeTitle(result.card.wikiTitle) !== normalizeTitle(batch[index] ?? '')) continue;
        seen.add(result.card.id);
        cards.push(toPackDisplayCard(result.card));
        if (cards.length >= MONTHLY_PACK_CARD_COUNT) break;
      }
    }
    if (cards.length < MONTHLY_PACK_CARD_COUNT) {
      return fail('Could not prepare five eligible cards for this edition. Try again later.', 503);
    }

    const ordered = finalizePackLineup(
      cards,
      cards.map((card) => card.rarity),
      random,
    );
    const flagged = await flagDiscoveries(userId, ordered.cards);
    const copyPlan = planPackCopies(userId, flagged, ordered.variants, edition.month);
    timer.mark('draw');
    // Someone who closed the page while waiting must not pay for a pack they never saw.
    if (request.signal.aborted) return busy();
    const result = await steadyTransaction(async (tx) => {
      const debit = await tx.user.updateMany({
        where: { id: userId, coins: { gte: MONTHLY_PACK_COST } },
        data: {
          coins: { decrement: MONTHLY_PACK_COST },
          coinReason: coinReason('monthly_pack'),
          ...COUNT_OPENED_PACK,
        },
      });
      if (debit.count === 0) return { kind: 'insufficient' as const };

      await markFirstPulls(tx, userId, ordered.cards);
      await tx.userCard.createMany({ data: copyPlan.data });
      const purchase = await tx.packPurchase.create({
        data: {
          userId,
          packId: `monthly:${edition.month}`,
          seed,
          cost: MONTHLY_PACK_COST,
          refunded: 0,
          cards: {
            create: ordered.cards.map((card, slot) => ({ cardId: card.id, slot })),
          },
        },
        select: { id: true, createdAt: true },
      });
      const owner = await tx.user.findUnique({ where: { id: userId }, select: { coins: true } });
      return { kind: 'ok' as const, purchaseId: purchase.id, coinsRemaining: owner?.coins ?? 0 };
    });

    if (result.kind === 'insufficient')
      return fail(`You need ${MONTHLY_PACK_COST} WikiCoins to open this pack.`, 402);
    await notePlayed(userId);

    return NextResponse.json(
      {
        purchaseId: result.purchaseId,
        month: edition.month,
        name: `${edition.name} Booster`,
        cost: MONTHLY_PACK_COST,
        coinsRemaining: result.coinsRemaining,
        slots: ordered.cards.map((card, slot) => {
          const art = resolveCardImage({
            wikiTitle: card.wikiTitle,
            imageUrl: card.imageUrl,
          });
          return {
            slot,
            rarity: ordered.tiers[slot] ?? card.rarity,
            variant: ordered.variants[slot] ?? { isFullArt: false, isShiny: false },
            card: {
              userCardId: copyPlan.cards[slot]!.userCardId,
              ...discoveryFields(copyPlan.cards[slot]),
              id: card.id,
              wikiTitle: card.wikiTitle,
              displayTitle: card.displayTitle,
              snippet: card.snippet,
              extract: card.extract,
              isSensitive: card.isSensitive,
              imageUrl: art.url,
              pageUrl: card.pageUrl,
              rarity: card.rarity,
              rarityLabel: RARITY_LABELS[card.rarity as RarityTier],
              raritySlug: RARITY_SLUGS[card.rarity as RarityTier],
              atk: card.atk,
              def: card.def,
              power: computePower(card.atk, card.def, card.rarity),
              pageviews: card.pageviews,
              categories: card.categories,
              variant: ordered.variants[slot],
              editionMonth: edition.month,
            },
          };
        }),
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof WikipediaBudgetExceededError) return busy();
    console.error('[packs/monthly] failed:', error);
    return fail('Could not open this monthly booster. You were not charged.', 500);
  } finally {
    preparing -= 1;
  }
});
