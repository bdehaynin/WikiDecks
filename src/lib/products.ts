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
    id: 'coins-1000',
    coins: 1_000,
    priceCents: 249,
    label: 'Pouch of Wikicoins',
    blurb: 'Enough for a Frontier Pack with change.',
  },
  {
    id: 'coins-2500',
    coins: 2_500,
    priceCents: 499,
    label: 'Stack of Wikicoins',
    blurb: 'Two themed boosters with change.',
  },
  {
    id: 'coins-5000',
    coins: 5_000,
    priceCents: 899,
    label: 'Hoard of Wikicoins',
    blurb: 'Serious auction capital.',
  },
  {
    id: 'coins-5500',
    coins: 5_500,
    priceCents: 999,
    label: 'Chest of Wikicoins',
    blurb: 'Ten percent bonus wikicoins included.',
  },
  {
    id: 'coins-13000',
    coins: 13_000,
    priceCents: 1999,
    label: 'Vault of Wikicoins',
    blurb: 'Thirty percent bonus wikicoins included.',
  },
];

export function getCoinBundle(bundleId: string): CoinBundle | null {
  return COIN_BUNDLES.find((bundle) => bundle.id === bundleId) ?? null;
}

/**
 * Instant booster recharge: 10 stockpiled packs for $1.99 USD.
 *
 * Unlike coin bundles this credits `User.freeBoosters` (capped at
 * `BOOSTER_CAP` - overflow is discarded, same as accrual), not coins. Sold
 * through Stripe `price_data` like the bundles, so no dashboard price id is
 * needed; the webhook credits from this table, never the request.
 */
export const PACK_RECHARGE_PACKS = 10;

/** Amount charged, in cents. */
export const PACK_RECHARGE_PRICE_CENTS = 199;

export const PACK_RECHARGE_LABEL = 'Booster Recharge';

export const PACK_RECHARGE_BLURB =
  'Ten standard boosters stockpiled instantly. Overflow past the 10-pack cap is lost - spend down first.';

/** Human price in USD, e.g. 999 -> "$9.99". */
export function formatCents(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
  }).format(cents / 100);
}
