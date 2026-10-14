/**
 * app/api/packs/purchase/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/packs/purchase` - buy a booster pack with coins.
 *
 * This is the one route where money and rewards move, so it is the one route
 * that has to assume the caller is hostile. The defences, in order:
 *
 *   1. **Authentication.** No session, no purchase. Checked before any
 *      database work so an anonymous flood costs nothing.
 *   2. **Burst guard.** A shared database-backed limiter allows ordinary
 *      openings and requires Turnstile only after rapid repeat activity.
 *   2. **Server-minted seed.** The request body may *not* contain a seed. A
 *      client that could choose its own seed could re-roll until it liked the
 *      result. The seed is generated here from `crypto.randomUUID()` (122 bits
 *      of CSPRNG entropy), stored, and returned.
 *   3. **Optimistic coin deduction.** `UPDATE users SET coins = coins - cost
 *      WHERE id = ? AND coins >= cost` is a single atomic statement. If two
 *      requests race, only one still satisfies `coins >= cost`, so the loser
 *      updates zero rows and is rejected. This is why the balance check and
 *      the deduction are the *same* statement rather than a read then a write.
 *   4. **One transaction.** Deduction, the purchase record, the `UserCard`
 *      grants and the `PackPurchaseCard` rows all commit together or not at
 *      all. A crash mid-way cannot take coins without granting cards.
 *   5. **Duplicate handling.** `UserCard` rows are instances, so a
 *      pack that rolls a card the player already owns grants another copy,
 *      one row per slot with its rolled treatment.
 *
 * ## Deliberately not done here
 *
 * There is no client-supplied idempotency key. It is tempting to accept one and
 * replay the previous result on retry, but that only moves the trust problem -
 * the server would have to trust a key it did not mint. A UUID v4 minted
 * server-side, stored on a unique column, gives the same practical replay
 * protection without trusting the client for anything.
 */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { planPackCopies } from '@/lib/server/pack-copies';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { guardPackAction } from '@/lib/server/pack-action-guard';
import { createRandom, hashSeed, PACKS, rollPackRarities, type PackDefinition } from '@/lib/packs';
import { ensurePackStock, mintPackDiscoveryCard } from '@/lib/server/pack-resolver';
import type { CardVariant } from '@/lib/cards/variants';
import { finalizePackLineup } from '@/lib/packs/generation';
import {
  computePower,
  RARITY_LABELS,
  RARITY_SLUGS,
  RARITY_TIERS,
  type RarityTier,
} from '@/lib/scoring';

export const runtime = 'nodejs';
/** Never cache: this endpoint moves coins. */
export const dynamic = 'force-dynamic';

interface PurchaseBody {
  packId?: unknown;
  /** Cloudflare Turnstile token, issued by the widget and single-use. */
  turnstileToken?: unknown;
}

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

/** Minimal shape of a `Card` row needed to draw from and to render. */
interface CatalogueCard {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  /** Article lead; minted cards always carry it, catalogue rows may predate it. */
  isSensitive?: boolean;
  imageUrl: string | null;
  customImageUrl: string | null;
  pageUrl: string | null;
  rarity: RarityTier;
  atk: number;
  def: number;
  pageviews: number;
  categories: string[];
}

const CARD_SELECT = {
  id: true,
  wikiTitle: true,
  displayTitle: true,
  snippet: true,
  isSensitive: true,
  imageUrl: true,
  customImageUrl: true,
  pageUrl: true,
  rarity: true,
  atk: true,
  def: true,
  pageviews: true,
  categories: true,
} as const;

export async function POST(request: Request) {
  // 1. Authentication, before any database work.
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to buy a pack.', 401);
  }

  // 2. Validate the requested pack. The seed is never read from the body.
  let body: PurchaseBody;
  try {
    body = (await request.json()) as PurchaseBody;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const packId = typeof body.packId === 'string' ? body.packId : '';
  const pack = PACKS.find((candidate) => candidate.id === packId);
  if (!pack) {
    return fail('Unknown pack.', 400, { available: PACKS.map((candidate) => candidate.id) });
  }

  // 2b. Shared burst guard: ordinary opens pass without Turnstile; rapid
  // repeat opens require a fresh, single-use token before catalogue work.
  const guard = await guardPackAction({
    userId,
    token: typeof body.turnstileToken === 'string' ? body.turnstileToken : null,
    ip: clientIpFromHeaders(request.headers),
  });
  if (!guard.allowed) return fail(guard.message, guard.status, { code: guard.code });

  // 3. The catalogue must be in the database. Drawing from the live Wikipedia
  //    fallback would mint cards that have no row, so nothing could be granted
  //    or later displayed.
  const catalogue = await prisma.card.findMany({
    select: CARD_SELECT,
    orderBy: [{ rarity: 'desc' }, { pageviews: 'desc' }],
  });

  if (catalogue.length === 0) {
    return fail(
      'The card catalogue is empty. Run `npm run db:seed` to generate cards before selling packs.',
      503,
    );
  }

  // 4. Mint the seed server-side. This is what makes the draw auditable and
  //    makes a rigged (client-chosen) seed impossible.
  const seed = randomUUID();

  // 4b. Fill stockless tiers and attempt one natural-rarity Wikipedia
  //     discovery BEFORE the money transaction (network I/O must never hold
  //     one open). These cards persist as ordinary rows and can only fill
  //     slots whose requested rarity matches. The purchase record stores the
  //     granted card ids alongside the seeded rarity rolls.
  const stockByTier = Object.fromEntries(RARITY_TIERS.map((tier) => [tier, 0])) as Record<
    RarityTier,
    number
  >;
  for (const card of catalogue) stockByTier[card.rarity] += 1;
  const requested = rollPackRarities(pack, createRandom(hashSeed(`${pack.id}:${seed}`)));
  const { minted } = await ensurePackStock(requested, stockByTier);
  const poolTitles = new Set(catalogue.map((card) => card.wikiTitle));
  for (const card of minted) poolTitles.add(card.wikiTitle);
  const discovery =
    minted.find((card) => requested.includes(card.rarity)) ??
    (await mintPackDiscoveryCard(requested, poolTitles));
  const discoveryRow: CatalogueCard | undefined = discovery
    ? {
        id: discovery.id,
        wikiTitle: discovery.wikiTitle,
        displayTitle: discovery.displayTitle,
        snippet: discovery.snippet,
        isSensitive: discovery.isSensitive,
        imageUrl: discovery.imageUrl,
        customImageUrl: null,
        pageUrl: discovery.pageUrl,
        rarity: discovery.rarity,
        atk: discovery.atk,
        def: discovery.def,
        pageviews: discovery.pageviews,
        categories: discovery.categories,
      }
    : undefined;
  const fullCatalogue: CatalogueCard[] = [
    ...catalogue,
    ...minted.map((card) => ({
      id: card.id,
      wikiTitle: card.wikiTitle,
      displayTitle: card.displayTitle,
      snippet: card.snippet,
      isSensitive: card.isSensitive,
      imageUrl: card.imageUrl,
      customImageUrl: null,
      pageUrl: card.pageUrl,
      rarity: card.rarity,
      atk: card.atk,
      def: card.def,
      pageviews: card.pageviews,
      categories: card.categories,
    })),
    ...(discoveryRow && !minted.some((card) => card.id === discoveryRow.id) ? [discoveryRow] : []),
  ];

  try {
    const result = await prisma.$transaction(async (tx) => {
      /*
       * 5. Deduct coins atomically.
       *
       * The `coins >= cost` predicate is the whole trick: if two concurrent
       * requests both try to spend the last pack, the second updates zero rows
       * because the balance no longer satisfies it. Checking `coins` first and
       * deducting afterwards would leave a read-modify-write race between the
       * two statements.
       */
      const debited = await tx.user.updateMany({
        where: { id: userId, coins: { gte: pack.cost } },
        data: { coins: { decrement: pack.cost } },
      });

      if (debited.count === 0) {
        // Either the account vanished (session outlived it) or the player
        // cannot afford the pack. Both are reported identically so the route
        // cannot be used to confirm which accounts exist.
        return { kind: 'insufficient' as const };
      }

      // 6. Roll the pack from the server-minted seed over the topped-up
      //    catalogue (drawn identically outside the transaction above).
      const {
        cards: drawn,
        deliveredRarities,
        requestedRarities,
        variants,
      } = drawPack(pack, seed, fullCatalogue, discoveryRow);

      if (drawn.length === 0) {
        // Defensive: unreachable given the catalogue check above, but refund
        // rather than charge for nothing.
        await tx.user.update({
          where: { id: userId },
          data: { coins: { increment: pack.cost } },
        });
        return { kind: 'empty' as const };
      }

      // 7. Grant every drawn card as its own instance - duplicates are
      //    real copies now, one row each with its rolled treatment.
      //    Variants persist per copy, index-aligned with `drawn`.
      const copyPlan = planPackCopies(userId, drawn, variants);
      await tx.userCard.createMany({ data: copyPlan.data });

      // 8. No duplicate refunds: the player paid for `cardCount` cards and
      //    receives `cardCount` instances. `PackPurchase.refunded` stays as
      //    the audit column and records 0.

      // 9. Record the purchase. `PackPurchase.seed` is unique, so an
      //    (implausible) collision is a hard error and the transaction rolls
      //    back rather than double-charging.
      const purchase = await tx.packPurchase.create({
        data: {
          userId,
          packId: pack.id,
          seed,
          cost: pack.cost,
          refunded: 0,
          cards: {
            create: drawn.map((card, index) => ({ cardId: card.id, slot: index })),
          },
        },
        select: { id: true, createdAt: true },
      });

      // Slots are returned in ascending reveal order; every slot grants.
      const slots = drawn.map((card, index) => {
        return {
          slot: index,
          duplicate: false,
          refundedCoins: 0,
          rolledRarity: deliveredRarities[index] ?? card.rarity,
          variant: variants[index] ?? { isFullArt: false, isShiny: false },
          card: {
            ...toRewardCard(card, variants[index] ?? { isFullArt: false, isShiny: false }),
            userCardId: copyPlan.cards[index]!.userCardId,
          },
        };
      });

      const after = await tx.user.findUnique({
        where: { id: userId },
        select: { coins: true },
      });

      return {
        kind: 'ok' as const,
        seed,
        purchaseId: purchase.id,
        purchasedAt: purchase.createdAt,
        cost: pack.cost,
        refundedCoins: 0,
        coinsRemaining: after?.coins ?? 0,
        slots,
        downgraded: requestedRarities.some((rarity, index) => rarity !== deliveredRarities[index]),
      };
    });

    if (result.kind === 'insufficient') {
      return fail('You do not have enough WikiCoins for that pack.', 402, { required: pack.cost });
    }

    if (result.kind === 'empty') {
      return fail('That pack could not be opened. You have not been charged.', 503);
    }

    const granted = result.slots.filter((slot) => slot.card !== null).length;

    return NextResponse.json(
      {
        purchaseId: result.purchaseId,
        packId: pack.id,
        packName: pack.name,
        seed: result.seed,
        purchasedAt: result.purchasedAt.toISOString(),
        cost: result.cost,
        refundedCoins: result.refundedCoins,
        coinsRemaining: result.coinsRemaining,
        downgraded: result.downgraded,
        slots: result.slots,
        granted,
        duplicates: result.slots.length - granted,
      },
      { status: 201 },
    );
  } catch (error) {
    // The transaction has already rolled back, so the player is whole.
    console.error('[purchase] transaction failed:', error);
    return fail('The purchase could not be completed. You have not been charged.', 500);
  }
}

// ---------------------------------------------------------------------------
// Deterministic draw
// ---------------------------------------------------------------------------

/**
 * Roll a pack from a server-minted seed.
 *
 * Uses the same primitives as the preview endpoint (`lib/packs.ts`), so a
 * purchase is reproducible from its stored seed - which is what makes it
 * auditable when a player disputes a result.
 */
function drawPack(
  pack: PackDefinition,
  seed: string,
  catalogue: readonly CatalogueCard[],
  discoveryCard?: CatalogueCard,
): {
  cards: CatalogueCard[];
  deliveredRarities: RarityTier[];
  requestedRarities: RarityTier[];
  variants: CardVariant[];
} {
  const random = createRandom(hashSeed(`${pack.id}:${seed}`));
  const requestedRarities = rollPackRarities(pack, random);

  // Bucket by rarity so a rolled tier can be honoured directly.
  const buckets = new Map<RarityTier, CatalogueCard[]>();
  for (const card of catalogue) {
    const bucket = buckets.get(card.rarity);
    if (bucket) bucket.push(card);
    else buckets.set(card.rarity, [card]);
  }

  const used = new Set<string>();
  const cards: CatalogueCard[] = [];
  const deliveredRarities: RarityTier[] = [];

  let discoveryUsed = false;
  for (const desired of requestedRarities) {
    // Walk *down* the ladder only: a player must never receive a rarer card
    // than the odds they paid for.
    let picked: CatalogueCard | undefined;
    if (!discoveryUsed && discoveryCard?.rarity === desired) {
      picked = discoveryCard;
      discoveryUsed = true;
    }

    for (
      let i = picked ? RARITY_TIERS.length : RARITY_TIERS.indexOf(desired);
      i < RARITY_TIERS.length;
      i += 1
    ) {
      const tier = RARITY_TIERS[i] as RarityTier;
      const candidates = (buckets.get(tier) ?? []).filter((card) => !used.has(card.id));
      if (candidates.length === 0) continue;
      picked = candidates[Math.floor(random() * candidates.length)];
      break;
    }

    if (!picked) {
      // Ladder exhausted: take anything unused, else recycle. Real packs do
      // contain duplicates, and showing one beats rendering an empty slot.
      const spare = catalogue.filter((card) => !used.has(card.id));
      const pool = spare.length > 0 ? spare : [...catalogue];
      picked = pool[Math.floor(random() * pool.length)];
    }

    if (!picked) break;
    used.add(picked.id);
    cards.push(picked);
    deliveredRarities.push(picked.rarity);
  }

  // Ascending reveal order (C → L) with variants rolled pre-sort:
  // `finalizePackLineup` permutes cards, tiers and variants together so
  // slot i, its rarity and its treatment stay aligned. Slots are stored in
  // reveal order - still reproducible from the seed, since rolls and sort
  // are deterministic.
  const variantRandom = createRandom(hashSeed(`${pack.id}:${seed}:variants`));
  const ordered = finalizePackLineup(cards, deliveredRarities, variantRandom);
  const orderedRequested = [...requestedRarities].sort(
    (a, b) => RARITY_TIERS.indexOf(a) - RARITY_TIERS.indexOf(b),
  );

  return {
    cards: ordered.cards,
    deliveredRarities: ordered.tiers,
    requestedRarities: orderedRequested,
    variants: ordered.variants,
  };
}

/** Shape returned to the client for a granted card. */
function toRewardCard(card: CatalogueCard, variant: CardVariant) {
  // Same precedence as everywhere else: DB custom value, override map, scraped art.
  const art = resolveCardImage({
    wikiTitle: card.wikiTitle,
    customImageUrl: card.customImageUrl,
    imageUrl: card.imageUrl,
  });
  return {
    id: card.id,
    wikiTitle: card.wikiTitle,
    displayTitle: card.displayTitle,
    snippet: card.snippet,
    isSensitive: card.isSensitive,
    imageUrl: art.url,
    pageUrl: card.pageUrl ?? `https://en.wikipedia.org/wiki/${card.wikiTitle.replace(/ /g, '_')}`,
    rarity: card.rarity,
    rarityLabel: RARITY_LABELS[card.rarity],
    raritySlug: RARITY_SLUGS[card.rarity],
    atk: card.atk,
    def: card.def,
    power: computePower(card.atk, card.def, card.rarity),
    pageviews: card.pageviews,
    categories: card.categories,
    variant,
  };
}
