/**
 * lib/products.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the product catalogue.
 *
 * Prices shown on /pro and charged by the checkout route must come from the
 * same table — these tests pin that table's shape so a malformed bundle
 * (zero coins, zero price, duplicate id) fails loudly instead of reaching
 * Stripe.
 */

import { describe, expect, it } from 'vitest';

import { COIN_BUNDLES, formatCents, getCoinBundle } from './products';

describe('COIN_BUNDLES', () => {
  it('defines three bundles with unique ids', () => {
    const ids = COIN_BUNDLES.map((bundle) => bundle.id);
    expect(ids).toEqual(['coins-1000', 'coins-5500', 'coins-13000']);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('charges a positive price for a positive coin amount', () => {
    for (const bundle of COIN_BUNDLES) {
      expect(bundle.coins).toBeGreaterThan(0);
      expect(bundle.priceCents).toBeGreaterThan(0);
      expect(Number.isInteger(bundle.priceCents)).toBe(true);
      expect(bundle.label.length).toBeGreaterThan(0);
    }
  });

  it('improves the per-coin rate with size', () => {
    const rates = COIN_BUNDLES.map((bundle) => bundle.priceCents / bundle.coins);
    expect(rates.length).toBe(3);
    const [small, medium, large] = rates as [number, number, number];
    expect(medium).toBeLessThan(small);
    expect(large).toBeLessThan(medium);
  });
});

describe('getCoinBundle', () => {
  it('returns the bundle for a known id', () => {
    expect(getCoinBundle('coins-5500')?.coins).toBe(5_500);
  });

  it('returns null for unknown ids', () => {
    expect(getCoinBundle('coins-999999')).toBeNull();
    expect(getCoinBundle('')).toBeNull();
  });
});

describe('formatCents', () => {
  it('formats CAD amounts', () => {
    expect(formatCents(249)).toBe('$2.49');
    expect(formatCents(999)).toBe('$9.99');
    expect(formatCents(1999)).toBe('$19.99');
  });
});
