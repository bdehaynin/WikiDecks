'use client';

/**
 * components/pro-checkout.tsx
 * ---------------------------------------------------------------------------
 * Purchase buttons for the /pro page: coin bundles, PRO subscription, and
 * portal management.
 *
 * All money decisions happen server-side. This component only starts a
 * Checkout Session and redirects the browser to Stripe - card data never
 * touches our servers. Display estimates derive from the same USD catalogue
 * as the checkout route; Stripe supplies the final localized payment quote.
 */

import { PRO_PRICE_USD_MONTHLY } from '@/lib/pro';
import { useEffect, useState } from 'react';
import { AlertCircle, Crown, Loader2, PackageOpen, Settings2 } from 'lucide-react';

import {
  COIN_BUNDLES,
  PACK_RECHARGE_BLURB,
  PACK_RECHARGE_LABEL,
  PACK_RECHARGE_PACKS,
  PACK_RECHARGE_PRICE_CENTS,
} from '@/lib/products';
import { PURCHASES_PAUSED_LABEL, PURCHASES_PAUSED_MESSAGE, purchasesPaused } from '@/lib/purchases';
import { errorMessage, openBillingPortal, startCheckout } from '@/lib/api-client';
import { usePlayer } from './player-provider';
import { CurrencySelector, usePrices } from './price-provider';
import { WikicoinIcon } from './wikicoin-icon';

/**
 * Redirect to a Checkout Session.
 *
 * Stripe's current integration path is a plain redirect to the session URL
 * returned by our checkout route (the legacy `redirectToCheckout` helper no
 * longer exists in `@stripe/stripe-js`). Nothing sensitive is involved: the
 * URL is single-use and Stripe-hosted.
 */
function redirectToSession(url: string | null): void {
  if (!url) {
    throw new Error('Checkout started but no redirect URL was returned.');
  }
  window.location.href = url;
}

export function ProCheckout() {
  const { formatPrice, chargeFor } = usePrices();
  const { isPro, refresh } = usePlayer();
  const paused = purchasesPaused();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Stripe can redirect back before its webhook has granted PRO. Re-read the
  // server-backed entitlement for a short window so the plan button and nav
  // update without asking the player to reload.
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('session_id')) return;
    let attempts = 0;
    let refreshing = false;
    const poll = async () => {
      if (refreshing || attempts >= 15) return;
      refreshing = true;
      try {
        await refresh();
      } finally {
        attempts += 1;
        refreshing = false;
        if (attempts >= 15) window.clearInterval(timer);
      }
    };
    const timer = window.setInterval(() => void poll(), 2_000);
    void poll();
    return () => window.clearInterval(timer);
  }, [refresh]);

  async function run(actionId: string, task: () => Promise<void>) {
    if (pending) return;
    setPending(actionId);
    setError(null);
    try {
      await task();
    } catch (cause) {
      // 409 = already PRO, 503 = Stripe keys missing: the route already
      // phrased these for players, so surface them verbatim.
      setError(errorMessage(cause, 'Checkout failed. Please try again.'));
    } finally {
      setPending(null);
    }
  }

  const buyBundle = (bundleId: string, priceCents: number) =>
    run(`bundle:${bundleId}`, async () => {
      const session = await startCheckout('coins', bundleId, undefined, chargeFor(priceCents));
      redirectToSession(session.url);
    });

  const subscribe = () =>
    run('pro', async () => {
      const session = await startCheckout(
        'pro',
        undefined,
        undefined,
        chargeFor(Math.round(PRO_PRICE_USD_MONTHLY * 100)),
      );
      redirectToSession(session.url);
    });

  const recharge = () =>
    run('packs', async () => {
      const session = await startCheckout(
        'packs',
        undefined,
        undefined,
        chargeFor(PACK_RECHARGE_PRICE_CENTS),
      );
      redirectToSession(session.url);
    });

  const manage = () =>
    run('portal', async () => {
      const { url } = await openBillingPortal();
      window.location.href = url;
    });

  return (
    <div className="space-y-8">
      <CurrencySelector />
      {paused ? (
        <p role="status" className="panel px-4 py-2.5 text-sm text-ink">
          {PURCHASES_PAUSED_MESSAGE}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}

      {/* ------------------------------------------------------- PRO plan */}
      <section aria-labelledby="pro-plan" className="panel overflow-hidden">
        <div className="bg-gradient-to-r from-amber-400/15 to-yellow-500/5 px-6 py-5">
          <h2 id="pro-plan" className="flex items-center gap-2 text-lg font-semibold text-ink">
            <Crown className="h-5 w-5 text-amber-400" aria-hidden />
            WikiDecks PRO
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            <span className="font-mono text-xl tabular-nums text-ink">
              {formatPrice(Math.round(PRO_PRICE_USD_MONTHLY * 100))}
            </span>{' '}
            <span className="text-slate-500">per month. Cancel anytime in billing settings.</span>
          </p>
        </div>
        <div className="px-6 py-5">
          <ul className="grid gap-2 text-sm text-ink-secondary sm:grid-cols-2">
            <li>3-minute free-pack cooldown (vs 10 minutes)</li>
            <li>One 15-card PRO pack every 24 hours</li>
            <li>Send 20 battle challenges a day (vs 3); accepting is unlimited</li>
            <li>10 active auction listings (vs 5)</li>
            <li>30-day market sales overview by rarity</li>
          </ul>
          {isPro ? (
            <button
              type="button"
              onClick={() => void manage()}
              disabled={pending !== null}
              className="btn-ghost mt-5"
            >
              {pending === 'portal' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Settings2 className="h-4 w-4" aria-hidden />
              )}
              {pending === 'portal' ? 'Opening…' : 'Manage subscription'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void subscribe()}
              disabled={paused || pending !== null}
              className="btn-primary mt-5"
            >
              {pending === 'pro' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Crown className="h-4 w-4" aria-hidden />
              )}
              {paused
                ? PURCHASES_PAUSED_LABEL
                : pending === 'pro'
                  ? 'Starting checkout…'
                  : 'Subscribe to PRO'}
            </button>
          )}
        </div>
      </section>

      {/* ---------------------------------------------------- Wikicoin bundles */}
      <section aria-labelledby="coin-bundles">
        <h2 id="coin-bundles" className="mb-3 text-lg font-semibold text-ink">
          Buy WikiCoins
        </h2>{' '}
        <p className="mb-4 text-sm text-ink-muted">
          One-time purchases. WikiCoins land when Stripe confirms payment - usually within seconds
          of checkout completing.
        </p>
        <ul className="grid gap-4 md:grid-cols-3">
          {COIN_BUNDLES.map((bundle) => {
            const actionId = `bundle:${bundle.id}`;
            const busy = pending === actionId;
            return (
              <li key={bundle.id} className="panel flex flex-col p-5">
                <h3 className="text-base font-semibold text-ink">{bundle.label}</h3>
                <p className="mt-0.5 text-xs text-slate-500">{bundle.blurb}</p>
                <p className="mt-3 flex items-baseline gap-2">
                  <span className="flex items-center gap-1 font-mono text-lg tabular-nums text-amber-700 dark:text-amber-300">
                    <WikicoinIcon />
                    {bundle.coins.toLocaleString('en-US')}
                  </span>
                  <span className="font-mono text-sm tabular-nums text-ink-muted">
                    {formatPrice(bundle.priceCents)}
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => void buyBundle(bundle.id, bundle.priceCents)}
                  disabled={paused || pending !== null}
                  className="btn-primary mt-4 w-full"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  {paused
                    ? PURCHASES_PAUSED_LABEL
                    : busy
                      ? 'Starting checkout…'
                      : `Buy for ${formatPrice(bundle.priceCents)}`}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {/* --------------------------------------------- Booster recharge */}
      <section aria-labelledby="booster-recharge">
        <h2 id="booster-recharge" className="mb-3 text-lg font-semibold text-ink">
          Instant booster recharge
        </h2>
        <p className="mb-4 text-sm text-ink-muted">
          One-time purchase. Packs are added after payment is confirmed.
        </p>
        <div className="panel flex flex-col p-5 sm:flex-row sm:items-center sm:gap-6">
          <div className="flex-1">
            <h3 className="text-base font-semibold text-ink">{PACK_RECHARGE_LABEL}</h3>
            <p className="mt-0.5 text-xs text-slate-500">{PACK_RECHARGE_BLURB}</p>
            <p className="mt-3 flex items-baseline gap-2">
              <span className="font-mono text-lg tabular-nums text-emerald-700 dark:text-emerald-300">
                {PACK_RECHARGE_PACKS} boosters
              </span>
              <span className="font-mono text-sm tabular-nums text-ink-muted">
                {formatPrice(PACK_RECHARGE_PRICE_CENTS)}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => void recharge()}
            disabled={paused || pending !== null}
            className="btn-primary mt-4 w-full sm:mt-0 sm:w-auto"
          >
            {pending === 'packs' ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <PackageOpen className="h-4 w-4" aria-hidden />
            )}
            {paused
              ? PURCHASES_PAUSED_LABEL
              : pending === 'packs'
                ? 'Starting checkout…'
                : `Recharge for ${formatPrice(PACK_RECHARGE_PRICE_CENTS)}`}
          </button>
        </div>
      </section>
    </div>
  );
}
