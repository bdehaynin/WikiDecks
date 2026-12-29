/**
 * lib/products.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the product catalogue.
 *
 * Prices shown on /pro and charged by the checkout route must come from the
 * same table - these tests pin that table's shape so a malformed bundle
 * (zero coins, zero price, duplicate id) fails loudly instead of reaching
 * Stripe.
 */

import { describe, expect, it } from 'vitest';

import { COIN_BUNDLES, firstPurchaseBonus, formatCents, getCoinBundle } from './products';

describe('COIN_BUNDLES', () => {
  it('sells exactly two bundles, 2,500 for $3.49 and 6,000 for $6.49', () => {
    expect(COIN_BUNDLES.map((bundle) => [bundle.id, bundle.coins, bundle.priceCents])).toEqual([
      ['coins-2500', 2_500, 349],
      ['coins-6000', 6_000, 649],
    ]);
  });

  it('charges a positive price for a positive coin amount', () => {
    for (const bundle of COIN_BUNDLES) {
      expect(bundle.coins).toBeGreaterThan(0);
      expect(bundle.priceCents).toBeGreaterThan(0);
      expect(Number.isInteger(bundle.priceCents)).toBe(true);
      expect(bundle.label.length).toBeGreaterThan(0);
    }
  });

  it('prices the larger bundle at a better rate per coin', () => {
    const [small, large] = COIN_BUNDLES.map((bundle) => bundle.priceCents / bundle.coins) as [
      number,
      number,
    ];
    expect(large).toBeLessThan(small);
  });
});

describe('firstPurchaseBonus', () => {
  it('doubles the small bundle once, and never the large one', () => {
    expect(firstPurchaseBonus('coins-2500', 2_500, true)).toBe(2_500);
    expect(firstPurchaseBonus('coins-2500', 2_500, false)).toBe(0);
    expect(firstPurchaseBonus('coins-6000', 6_000, true)).toBe(0);
    expect(firstPurchaseBonus(undefined, 5_000, true)).toBe(0);
  });
});

describe('getCoinBundle', () => {
  it('returns the bundle for a known id', () => {
    expect(getCoinBundle('coins-6000')?.coins).toBe(6_000);
  });

  it('returns null for unknown ids', () => {
    expect(getCoinBundle('coins-999999')).toBeNull();
    expect(getCoinBundle('')).toBeNull();
  });
});

describe('formatCents', () => {
  it('formats USD amounts', () => {
    expect(formatCents(349)).toBe('$3.49');
    expect(formatCents(999)).toBe('$9.99');
    expect(formatCents(1999)).toBe('$19.99');
  });
});
