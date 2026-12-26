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

import { cn } from '@/lib/cn';
import { useSession } from 'next-auth/react';
import { PRO_PRICE_USD_MONTHLY } from '@/lib/pro';
import { useEffect, useState } from 'react';
import { AlertCircle, Crown, Gift, Loader2, PackageOpen, Settings2 } from 'lucide-react';

import {
  COIN_BUNDLES,
  PACK_RECHARGE_BLURB,
  PACK_RECHARGE_LABEL,
  PACK_RECHARGE_PACKS,
  PACK_RECHARGE_PRICE_CENTS,
} from '@/lib/products';
import { errorMessage, getBoosters, openBillingPortal, startCheckout } from '@/lib/api-client';
import { BOOSTER_CAP } from '@/lib/boosters';
import { PRO_GIFT_MAX_DISCOUNT, PRO_GIFT_MIN_PRICE_CENTS } from '@/lib/pro-gifts';
import { GiftProModal } from './gift-pro-modal';
import { usePlayer } from './player-provider';
import { CurrencySelector, usePrices, usePurchaseLock } from './price-provider';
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
    throw new Error('The payment page did not open. You have not been charged. Please try again.');
  }
  window.location.href = url;
}

export function ProCheckout() {
  const { formatPrice, chargeFor } = usePrices();
  const { isPro, coins, refresh } = usePlayer();
  const { status } = useSession();
  // Which button is right is only known once the account is read: a member was shown "Subscribe".
  const reading = coins === null && status !== 'unauthenticated';
  const purchaseLock = usePurchaseLock();
  const paused = purchaseLock !== null;
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gifting, setGifting] = useState(false);
  const [giftSentTo, setGiftSentTo] = useState<string | null>(null);
  // Packs already held: the recharge only fills up to the cap, so they decide how many it adds.
  const [heldPacks, setHeldPacks] = useState<number | null>(null);
  useEffect(() => {
    if (status !== 'authenticated') return;
    let live = true;
    getBoosters()
      .then((state) => live && setHeldPacks(state.boosters))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [status]);
  const packsFull = heldPacks !== null && heldPacks >= BOOSTER_CAP;
  const packsAdded =
    heldPacks === null
      ? PACK_RECHARGE_PACKS
      : Math.max(0, Math.min(PACK_RECHARGE_PACKS, BOOSTER_CAP - heldPacks));

  // Back from a gift checkout (`?gift=sent&to=name`), or a link that opens
  // the gift picker straight away (`?gift=open`).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('gift') === 'sent')
      setGiftSentTo(params.get('to')?.slice(0, 40) || 'your friend');
    if (params.get('gift') === 'open') setGifting(true);
  }, []);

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
          {purchaseLock?.message}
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
            <span className="text-ink-muted">per month. Cancel anytime in Settings.</span>
          </p>
        </div>
        <div className="px-6 py-5">
          <ul className="grid gap-2 text-sm text-ink-secondary sm:grid-cols-2">
            <li>3-minute free-pack cooldown (vs 10 minutes)</li>
            <li>One 15-card PRO pack every 24 hours</li>
            <li>Send 20 battle challenges a day (vs 3); accepting is unlimited</li>
            <li>Host 10 group battles a day (vs 3)</li>
            <li>10 active auction listings (vs 5)</li>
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
              disabled={reading || paused || pending !== null}
              className={cn('btn-primary mt-5', reading && 'invisible')}
            >
              {pending === 'pro' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Crown className="h-4 w-4" aria-hidden />
              )}
              {paused
                ? purchaseLock?.label
                : pending === 'pro'
                  ? 'Starting checkout…'
                  : 'Subscribe to PRO'}
            </button>
          )}
        </div>
      </section>

      {/* ------------------------------------------------------ PRO gift */}
      <section aria-labelledby="pro-gift" className="panel overflow-hidden">
        <div className="flex flex-col gap-4 px-6 py-5 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <h2 id="pro-gift" className="flex items-center gap-2 text-lg font-semibold text-ink">
              <Gift className="h-5 w-5 text-amber-400" aria-hidden />
              Gift PRO to a friend
            </h2>
            <p className="mt-1 text-sm text-ink-secondary">
              1, 3, 6 or 12 months for anyone on your friends list. One-time payment, from{' '}
              {formatPrice(PRO_GIFT_MIN_PRICE_CENTS)}, up to {PRO_GIFT_MAX_DISCOUNT}% off for a
              year.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setGifting(true)}
            disabled={paused}
            className="btn-primary shrink-0"
          >
            <Gift className="h-4 w-4" aria-hidden />
            {paused ? purchaseLock?.label : 'Choose a friend'}
          </button>
        </div>
        {giftSentTo ? (
          <p
            role="status"
            className="border-t border-[var(--border)] px-6 py-3 text-sm text-ink-secondary"
          >
            Thank you! Your gift for <strong className="text-ink">{giftSentTo}</strong> is on its
            way: their PRO starts as soon as the payment is confirmed.
          </p>
        ) : null}
      </section>
      {gifting ? <GiftProModal onClose={() => setGifting(false)} /> : null}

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
                <p className="mt-0.5 text-xs text-ink-muted">{bundle.blurb}</p>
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
                    ? purchaseLock?.label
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
          Instant pack recharge
        </h2>
        <p className="mb-4 text-sm text-ink-muted">
          One-time purchase. Packs are added after payment is confirmed.
        </p>
        <div className="panel flex flex-col p-5 sm:flex-row sm:items-center sm:gap-6">
          <div className="flex-1">
            <h3 className="text-base font-semibold text-ink">{PACK_RECHARGE_LABEL}</h3>
            <p className="mt-0.5 text-xs text-ink-muted">{PACK_RECHARGE_BLURB}</p>
            {heldPacks !== null && heldPacks > 0 ? (
              <p className="mt-2 text-xs font-medium text-amber-800 dark:text-amber-200">
                {packsFull
                  ? `You hold ${BOOSTER_CAP} packs already. Open some first to recharge.`
                  : `You hold ${heldPacks} ${heldPacks === 1 ? 'pack' : 'packs'}, so a recharge would add ${packsAdded} now.`}
              </p>
            ) : null}
            <p className="mt-3 flex items-baseline gap-2">
              <span className="font-mono text-lg tabular-nums text-emerald-700 dark:text-emerald-300">
                {PACK_RECHARGE_PACKS} packs
              </span>
              <span className="font-mono text-sm tabular-nums text-ink-muted">
                {formatPrice(PACK_RECHARGE_PRICE_CENTS)}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => void recharge()}
            disabled={paused || pending !== null || packsFull}
            className="btn-primary mt-4 w-full sm:mt-0 sm:w-auto"
          >
            {pending === 'packs' ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <PackageOpen className="h-4 w-4" aria-hidden />
            )}
            {paused
              ? purchaseLock?.label
              : packsFull
                ? 'Your packs are full'
                : pending === 'packs'
                  ? 'Starting checkout…'
                  : `Recharge for ${formatPrice(PACK_RECHARGE_PRICE_CENTS)}`}
          </button>
        </div>
      </section>
    </div>
  );
}
