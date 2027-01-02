/**
 * lib/server/themed-pack-purchase.ts
 * ---------------------------------------------------------------------------
 * The paid half of a themed pack: the atomic debit-and-grant transaction and
 * the slot shape sent to the client.
 */

import { coinReason } from '@/lib/coin-ledger';
import { wikipediaArticleUrl } from '@/lib/card-details';
import { resolveCardImage } from '@/lib/artwork-overrides';
import type { CardVariant } from '@/lib/cards/variants';
import type { DisplayCard } from '@/lib/card-types';
import { COUNT_OPENED_PACK } from '@/lib/pack-unlock';
import { discoveryFields } from '@/lib/discoveries';
import { computePower, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { markFirstPulls, planPackCopies } from './pack-copies';
import { steadyTransaction } from '@/lib/server/steady-transaction';

/** A card as the themed pack deals it, whichever way it was found. */
export interface ThemedPackCard {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  /** Article lead, shown on the revealed card. */
  extract?: string;
  isSensitive: boolean;
  imageUrl: string | null;
  customImageUrl: string | null;
  pageUrl: string | null;
  rarity: RarityTier;
  atk: number;
  def: number;
  pageviews: number;
  categories: string[];
  /** Reveal markers, see `lib/discoveries`. */
  newToCollection?: boolean;
  worldFirst?: boolean;
  wantedBy?: DisplayCard['wantedBy'];
}

const NO_VARIANT: CardVariant = { isFullArt: false, isShiny: false };

/**
 * Debit the pack and grant every card, atomically, with the same
 * `coins >= cost` guard as the purchase route. Each drawn card is its own
 * owned copy with its rolled treatment; duplicates are real copies, no refunds.
 *
 * With `firstPackCost`, a player's very first pack of this theme costs that
 * instead. Whether it is the first is decided inside the transaction, under a
 * lock on the player's row, so two openings at once cannot both get it. When
 * `expectedCost` is given and the price decided there differs (the player
 * opened another pack of the theme meanwhile), nothing is charged and the
 * result is `price_changed`.
 */
export async function commitThemedPurchase(
  userId: string,
  theme: { slug: string; cost: number; firstPackCost?: number },
  seed: string,
  cards: readonly ThemedPackCard[],
  variants: readonly CardVariant[],
  expectedCost: number | null = null,
) {
  const copyPlan = planPackCopies(userId, cards, variants);
  const packId = `themed:${theme.slug}`;
  const result = await steadyTransaction(async (tx) => {
    let cost = theme.cost;
    if (theme.firstPackCost !== undefined) {
      await tx.$queryRaw`SELECT 1 FROM "users" WHERE "id" = ${userId} FOR UPDATE`;
      const earlier = await tx.packPurchase.count({ where: { userId, packId } });
      if (earlier === 0) cost = theme.firstPackCost;
    }
    if (expectedCost !== null && expectedCost !== cost) {
      return { kind: 'price_changed' as const, cost };
    }
    const debited = await tx.user.updateMany({
      where: { id: userId, coins: { gte: cost } },
      data: {
        coins: { decrement: cost },
        coinReason: coinReason('themed_pack', theme.slug),
        ...COUNT_OPENED_PACK,
      },
    });
    if (debited.count === 0) return { kind: 'insufficient' as const, cost };

    await markFirstPulls(tx, userId, cards);
    await tx.userCard.createMany({ data: copyPlan.data });

    const purchase = await tx.packPurchase.create({
      data: {
        userId,
        packId,
        seed,
        cost,
        refunded: 0,
        cards: {
          create: cards.map((card, index) => ({ cardId: card.id, slot: index })),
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
      cost,
      purchaseId: purchase.id,
      purchasedAt: purchase.createdAt,
      refundedCoins: 0,
      coinsRemaining: after?.coins ?? 0,
    };
  });
  if (result.kind !== 'ok') return result;
  return { ...result, userCardIds: copyPlan.cards.map((card) => card.userCardId) };
}

/** One revealed slot. `userCardId` is absent until the purchase has been committed. */
export function themedSlot(
  card: ThemedPackCard,
  index: number,
  rarity: RarityTier,
  variant: CardVariant | undefined,
  userCardId?: string,
) {
  const art = resolveCardImage({
    wikiTitle: card.wikiTitle,
    customImageUrl: card.customImageUrl,
    imageUrl: card.imageUrl,
  });
  const treatment = variant ?? NO_VARIANT;
  return {
    slot: index,
    rarity,
    variant: treatment,
    card: {
      ...(userCardId ? { userCardId } : {}),
      id: card.id,
      wikiTitle: card.wikiTitle,
      displayTitle: card.displayTitle,
      snippet: card.snippet,
      extract: card.extract,
      isSensitive: card.isSensitive,
      imageUrl: art.url,
      pageUrl: card.pageUrl ?? wikipediaArticleUrl(card.wikiTitle),
      rarity: card.rarity,
      rarityLabel: RARITY_LABELS[card.rarity],
      raritySlug: RARITY_SLUGS[card.rarity],
      atk: card.atk,
      def: card.def,
      power: computePower(card.atk, card.def, card.rarity),
      pageviews: card.pageviews,
      categories: card.categories,
      variant: treatment,
      ...discoveryFields(card),
    },
  };
}
