/**
 * lib/products.ts
 * ---------------------------------------------------------------------------
 * The product catalogue: coin bundles and price formatting.
 *
 * Pure module with zero server dependencies, so the `/pro` page can render
 * prices without bundling the Stripe server SDK into client JavaScript.
 * `lib/stripe.ts` re-exports these for server convenience; the definitions
 * live here exactly once.
 *
 * All prices are in US dollars, matching the Stripe dashboard.
 */

export interface CoinBundle {
  /** Stable id, stored in checkout metadata and the webhook record. */
  id: string;
  coins: number;
  /** Amount charged, in cents. */
  priceCents: number;
  /** Marketing label shown on the /pro page. */
  label: string;
  /** Short pitch shown under the label. */
  blurb: string;
}

export const COIN_BUNDLES: readonly CoinBundle[] = [
  {
    id: 'coins-2500',
    coins: 2_500,
    priceCents: 349,
    label: '2,500 WikiCoins',
    blurb: 'Use for packs and auctions.',
  },
  {
    id: 'coins-6000',
    coins: 6_000,
    priceCents: 649,
    label: '6,000 WikiCoins',
    blurb: 'Use for packs and auctions.',
  },
];

export function getCoinBundle(bundleId: string): CoinBundle | null {
  return COIN_BUNDLES.find((bundle) => bundle.id === bundleId) ?? null;
}

/** The only bundle a first purchase doubles: the larger one would hand out too many coins at once. */
export const FIRST_PURCHASE_BUNDLE_ID = 'coins-2500';

/** How many times over the small bundle is credited on a player's first coin purchase. */
export const FIRST_PURCHASE_MULTIPLIER = 2;

/** Extra coins a bundle brings on top of `coins`. Zero after the first coin purchase. */
export function firstPurchaseBonus(
  bundleId: string | null | undefined,
  coins: number,
  isFirstPurchase: boolean,
): number {
  return isFirstPurchase && bundleId === FIRST_PURCHASE_BUNDLE_ID
    ? coins * (FIRST_PURCHASE_MULTIPLIER - 1)
    : 0;
}

/**
 * Instant booster recharge: 10 stockpiled packs and one PRO pack for $1.99 USD.
 *
 * Unlike coin bundles this credits `User.freeBoosters` (capped at
 * `BOOSTER_CAP` - overflow is discarded, same as accrual) and
 * `User.proPackCredits` (never capped, never expires), not coins. Sold
 * through Stripe `price_data` like the bundles, so no dashboard price id is
 * needed; the webhook credits from this table, never the request.
 */
export const PACK_RECHARGE_PACKS = 10;

/** PRO packs added to each recharge, opened from the PRO pack with or without a subscription. */
export const PACK_RECHARGE_PRO_PACKS = 1;

/** Amount charged, in cents. */
export const PACK_RECHARGE_PRICE_CENTS = 199;

export const PACK_RECHARGE_LABEL = 'Booster Recharge';

export const PACK_RECHARGE_BLURB =
  '10 packs and a PRO pack of 15 cards, right away. You can hold 10 packs at most, so open yours first or the extra ones are lost.';

/** Human price in USD, e.g. 999 -> "$9.99". */
export function formatCents(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
  }).format(cents / 100);
}
