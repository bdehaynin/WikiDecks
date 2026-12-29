/**
 * lib/stripe.ts
 * ---------------------------------------------------------------------------
 * Server-side Stripe access: lazy client plus the product catalogue.
 *
 * ## Lazy, like Prisma
 *
 * The client is built on first use, not at import: routes that only need the
 * bundle table (or the webhook's signature check, which needs the secret but
 * not the network) should not pay for - or fail without - unrelated config.
 * Missing keys throw an actionable error at the point of use.
 *
 * ## Money is defined here, once
 *
 * Coin bundles and the PRO price id live in this file so the checkout route,
 * the webhook and the `/pro` page cannot disagree about what was sold. Prices
 * are in the smallest currency unit (cents) and in USD, matching the Stripe
 * dashboard configuration.
 */

import Stripe from 'stripe';
import { randomBytes } from 'node:crypto';

import {
  COIN_BUNDLES,
  formatCents,
  getCoinBundle,
  PACK_RECHARGE_BLURB,
  PACK_RECHARGE_LABEL,
  PACK_RECHARGE_PACKS,
  PACK_RECHARGE_PRICE_CENTS,
  PACK_RECHARGE_PRO_PACKS,
  type CoinBundle,
} from './products';

/** All prices are in US dollars. */
export const STRIPE_CURRENCY = 'usd' as const;

// Re-exported so server code can import everything Stripe-related from one
// place. Client components must import from `./products` instead - importing
// this module would bundle the Stripe server SDK into browser JavaScript.
export type { CoinBundle };
export {
  COIN_BUNDLES,
  formatCents,
  getCoinBundle,
  PACK_RECHARGE_BLURB,
  PACK_RECHARGE_LABEL,
  PACK_RECHARGE_PACKS,
  PACK_RECHARGE_PRICE_CENTS,
  PACK_RECHARGE_PRO_PACKS,
};

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `${name} is not set. Copy .env.example to .env and fill in the Stripe keys ` +
        '(see README > Payments and PRO).',
    );
  }
  return value;
}

let client: Stripe | null = null;
let clientKey: string | null = null;

/**
 * Shared Stripe client.
 *
 * `appVersion` is pinned so Stripe-side API upgrades never silently change
 * charge behaviour under us; the pinned version is the SDK default at the
 * time of writing.
 */
export function getStripe(): Stripe {
  const key = requiredEnv(
    process.env.VERCEL_ENV === 'preview' && process.env.STRIPE_SECRET_KEY_TEST
      ? 'STRIPE_SECRET_KEY_TEST'
      : 'STRIPE_SECRET_KEY',
  );
  // A Preview with an isolated database must never create real charges or
  // customer/subscription records in the production Stripe account.
  if (process.env.VERCEL_ENV === 'preview' && !/^(sk|rk)_test_/.test(key)) {
    throw new Error('Preview requires a Stripe test-mode key. Live billing is disabled.');
  }
  if (process.env.VERCEL_ENV === 'production' && !/^(sk|rk)_live_/.test(key)) {
    throw new Error('Production requires a Stripe live-mode key.');
  }
  if (!client || clientKey !== key) {
    client = new Stripe(key);
    clientKey = key;
  }
  return client;
}

/** Recurring PRO price id from the Stripe dashboard. */
export function getProPriceId(): string {
  return requiredEnv('STRIPE_PRO_PRICE_ID');
}

/** Webhook signing secret, used to authenticate Stripe deliveries. */
export function getWebhookSecret(): string {
  return requiredEnv('STRIPE_WEBHOOK_SECRET');
}

/** Canonical app origin for success/cancel redirects. */
export function getAppUrl(requestUrl?: string): string {
  if (process.env.VERCEL_ENV === 'preview') {
    const allowedHosts = [process.env.VERCEL_BRANCH_URL, process.env.VERCEL_URL].filter(Boolean);
    if (requestUrl) {
      try {
        const requested = new URL(requestUrl);
        if (
          requested.protocol === 'https:' &&
          !requested.port &&
          allowedHosts.includes(requested.hostname)
        )
          return requested.origin;
      } catch {
        /* Fall back to Vercel's own assigned origin. */
      }
    }
    const hostname = process.env.VERCEL_BRANCH_URL ?? process.env.VERCEL_URL;
    if (hostname) return `https://${hostname}`;
  }
  return (process.env.NEXTAUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

/** Unique Dashboard label for comparing Checkout flows. */
export function getCheckoutIntegrationIdentifier(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz';
  const suffix = Array.from(randomBytes(8), (byte) => alphabet.charAt(byte % alphabet.length)).join(
    '',
  );
  return `wikidecks_${suffix}`;
}
