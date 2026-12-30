'use client';

/**
 * components/store-offers.tsx
 * ---------------------------------------------------------------------------
 * The offers shown wherever WikiCoins or PRO are sold (the store popup, the
 * /pro page and Settings), drawn once so the three places look like one shop:
 *
 * - `CoinBundleRows`: amber rows, one per WikiCoin bundle, the price always in
 *   view, even while sales are paused (the button then says why).
 * - `GiftProOffer`: the PRO holo surface with the gift box art, for "Gift PRO
 *   to a friend".
 *
 * PRO itself is `ProCard` (standard-boosters-panel.tsx), shared the same way.
 */

import { useSession } from 'next-auth/react';
import { useEffect, useState } from 'react';
import { Gift, Loader2 } from 'lucide-react';

import { getAccount } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { firstPurchaseBonus, type CoinBundle } from '@/lib/products';

import { GiftArt, PRO_FOIL, PRO_HOLO_SURFACE } from './gift-art';
import { usePrices, usePurchaseLock } from './price-provider';
import { WikicoinIcon } from './wikicoin-icon';

const OFFER_BUTTON =
  'inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--pro-action-bg)] px-3 py-2 text-sm font-bold text-[var(--pro-action-text)] ring-1 ring-inset ring-[var(--pro-action-border)] transition-colors hover:bg-[var(--pro-action-hover)] disabled:opacity-50';

/** Whether this player's first WikiCoin purchase is still ahead of them. False until known. */
export function useFirstPurchase(): boolean {
  const { status } = useSession();
  const [firstPurchase, setFirstPurchase] = useState(false);
  useEffect(() => {
    if (status !== 'authenticated') return setFirstPurchase(status === 'unauthenticated');
    let live = true;
    getAccount()
      .then((account) => live && setFirstPurchase(account.firstPurchase === true))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [status]);
  return firstPurchase;
}

export function CoinBundleRows({
  bundles,
  firstPurchase,
  pending,
  onBuy,
}: {
  bundles: readonly CoinBundle[];
  /** The player never bought WikiCoins: the row says what their first purchase brings. */
  firstPurchase: boolean;
  /** The bundle whose checkout is starting, if any. */
  pending: string | null;
  onBuy: (bundle: CoinBundle) => void;
}) {
  const { formatPrice } = usePrices();
  const purchaseLock = usePurchaseLock();
  return (
    <ul className="space-y-3">
      {bundles.map((bundle) => {
        const bonus = firstPurchaseBonus(bundle.id, bundle.coins, firstPurchase);
        return (
          <li
            key={bundle.id}
            className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-400/25 bg-amber-400/[0.06] p-3 sm:gap-3"
          >
            <span
              aria-hidden
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 ring-1 ring-inset ring-amber-400/30 max-[350px]:hidden"
            >
              <WikicoinIcon />
            </span>
            <div className="min-w-[6rem] flex-1">
              <p className="text-base font-bold text-[var(--pro-text)] sm:text-lg">
                {bundle.label}
              </p>
              <p className="font-mono text-xs tabular-nums text-ink-secondary">
                {formatPrice(bundle.priceCents)},{' '}
                <span className="whitespace-nowrap">one-time</span>
              </p>
              {bonus > 0 ? (
                <p className="mt-0.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
                  First purchase: {(bundle.coins + bonus).toLocaleString('en-US')} instead of{' '}
                  {bundle.coins.toLocaleString('en-US')}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => onBuy(bundle)}
              disabled={purchaseLock !== null || pending !== null}
              aria-label={
                purchaseLock
                  ? `${bundle.label}: ${purchaseLock.label}`
                  : `Buy ${bundle.label} for ${formatPrice(bundle.priceCents)}`
              }
              className={OFFER_BUTTON}
            >
              {pending === bundle.id ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : null}
              {purchaseLock ? purchaseLock.label : 'Buy'}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function GiftProOffer({ onGift, className }: { onGift: () => void; className?: string }) {
  const purchaseLock = usePurchaseLock();
  return (
    <section
      aria-label="Gift PRO to a friend"
      className={cn(
        'relative flex items-center gap-3 overflow-hidden rounded-2xl border border-amber-500/40 p-3 pr-4 dark:border-amber-400/30',
        PRO_HOLO_SURFACE,
        className,
      )}
    >
      <div aria-hidden className={PRO_FOIL} />
      <GiftArt className="relative h-auto w-28 shrink-0 sm:w-36" />
      <div className="relative min-w-0 flex-1">
        <p className="inline-flex items-center gap-1.5 font-bold text-[var(--ink)]">
          <Gift className="h-4 w-4 text-amber-600 dark:text-amber-300" aria-hidden />
          Gift PRO to a friend
        </p>
        <p className="mt-0.5 text-xs text-ink-secondary">
          1 to 12 months for anyone on your friends list. One-time payment.
        </p>
        <button
          type="button"
          onClick={onGift}
          disabled={purchaseLock !== null}
          className={cn(OFFER_BUTTON, 'mt-2')}
        >
          {purchaseLock ? purchaseLock.label : 'Choose a friend'}
        </button>
      </div>
    </section>
  );
}
