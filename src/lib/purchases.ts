/**
 * lib/purchases.ts
 * ---------------------------------------------------------------------------
 * One switch for real-money sales.
 *
 * `next.config.mjs` sets NEXT_PUBLIC_PURCHASES_PAUSED at build time:
 * Production sells nothing unless PAYMENTS_ENABLED=true is set there, and
 * PAYMENTS_ENABLED=false pauses any other environment.
 *
 * Spending WikiCoins, the Stripe webhook and the billing portal are not
 * affected: only new real-money checkouts are refused.
 */

export function purchasesPaused(): boolean {
  return process.env.NEXT_PUBLIC_PURCHASES_PAUSED === 'true';
}

export const PURCHASES_PAUSED_MESSAGE = 'Purchases are not available yet.';

/** Replaces the call to action on every disabled buy button. */
export const PURCHASES_PAUSED_LABEL = 'Coming soon';
