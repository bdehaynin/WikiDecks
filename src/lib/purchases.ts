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

/**
 * Countries where real-money purchases are never offered, even once sales
 * reopen. The site stays fully usable there: playing, opening packs and
 * spending earned WikiCoins are unaffected. Only checkouts are refused.
 */
export const BLOCKED_PURCHASE_COUNTRIES: ReadonlySet<string> = new Set(['JP']);

export const PURCHASES_BLOCKED_IN_COUNTRY_MESSAGE = 'Purchases are not available in your country.';

/** Replaces the call to action on buy buttons for visitors in a blocked country. */
export const PURCHASES_BLOCKED_IN_COUNTRY_LABEL = 'Purchases are not available in your country';

/** The visitor's ISO country from Vercel's edge geolocation header, if any. */
export function requestCountry(request: Request): string | null {
  const country = request.headers.get('x-vercel-ip-country')?.trim().toUpperCase();
  return country && /^[A-Z]{2}$/.test(country) ? country : null;
}

export function purchasesBlockedIn(country: string | null | undefined): boolean {
  return Boolean(country && BLOCKED_PURCHASE_COUNTRIES.has(country.toUpperCase()));
}

export interface PurchaseLock {
  code: 'PURCHASES_PAUSED' | 'PURCHASES_BLOCKED_IN_COUNTRY';
  label: string;
  message: string;
}

/**
 * Why real-money buttons are disabled, or null when they are live. The global
 * pause wins: while sales are closed everywhere, every visitor sees the same
 * "Coming soon" state, and the country block takes over once sales reopen.
 */
export function purchaseLock(blockedInCountry: boolean): PurchaseLock | null {
  if (purchasesPaused()) {
    return {
      code: 'PURCHASES_PAUSED',
      label: PURCHASES_PAUSED_LABEL,
      message: PURCHASES_PAUSED_MESSAGE,
    };
  }
  if (blockedInCountry) {
    return {
      code: 'PURCHASES_BLOCKED_IN_COUNTRY',
      label: PURCHASES_BLOCKED_IN_COUNTRY_LABEL,
      message: PURCHASES_BLOCKED_IN_COUNTRY_MESSAGE,
    };
  }
  return null;
}

/** Server-side: the lock that applies to this request's checkout. */
export function purchaseLockForRequest(request: Request): PurchaseLock | null {
  return purchaseLock(purchasesBlockedIn(requestCountry(request)));
}
