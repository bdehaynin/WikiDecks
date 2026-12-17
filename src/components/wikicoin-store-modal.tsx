'use client';

/**
 * components/wikicoin-store-modal.tsx
 * ---------------------------------------------------------------------------
 * The store popup opened from the balance chip at the top right: buy
 * WikiCoins, or subscribe to PRO. Prices are the exact amounts charged (see
 * `lib/local-prices.ts`); PRO is billed in USD. Purchases hand off to Stripe
 * Checkout exactly like the settings page does.
 */

import { useState } from 'react';
import { Gift, Loader2 } from 'lucide-react';

import { errorMessage, startCheckout } from '@/lib/api-client';
import { COIN_BUNDLES } from '@/lib/products';

import { GiftProModal } from './gift-pro-modal';
import { ModalShell } from './modal-shell';
import { usePlayer } from './player-provider';
import { usePrices, usePurchaseLock } from './price-provider';
import { ProCard } from './standard-boosters-panel';
import { useToast } from './toast-provider';
import { WikicoinIcon } from './wikicoin-icon';

export function WikicoinStoreModal({ onClose }: { onClose: () => void }) {
  const { formatPrice, chargeFor } = usePrices();
  const { isPro } = usePlayer();
  const { notify } = useToast();
  const purchaseLock = usePurchaseLock();
  const paused = purchaseLock !== null;
  const [pending, setPending] = useState<string | null>(null);
  const [gifting, setGifting] = useState(false);

  async function buy(bundleId: string, priceCents: number) {
    if (pending) return;
    setPending(bundleId);
    try {
      const session = await startCheckout('coins', bundleId, undefined, chargeFor(priceCents));
      if (!session.url) throw new Error('Checkout started but no redirect URL was returned.');
      window.location.href = session.url;
    } catch (cause) {
      notify(errorMessage(cause, 'Checkout failed. Please try again.'));
      setPending(null);
    }
  }

  const bundles = COIN_BUNDLES;

  if (gifting) return <GiftProModal onClose={onClose} />;

  return (
    <ModalShell title="Store" onClose={onClose}>
      <section aria-label="Buy WikiCoins" className="space-y-3">
        <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--pro-text)]">
          <WikicoinIcon />
          Buy WikiCoins
        </h3>
        <p className="text-sm leading-relaxed text-ink-secondary">
          WikiCoins are used to open packs and to bid on auctions for rare cards. Purchases are
          one-time and non-refundable.
        </p>
        <ul className="space-y-3">
          {bundles.map((bundle) => (
            <li
              key={bundle.id}
              className="flex items-center gap-3 rounded-2xl border border-amber-400/25 bg-amber-400/[0.06] p-3"
            >
              <span
                aria-hidden
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 ring-1 ring-inset ring-amber-400/30"
              >
                <WikicoinIcon />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-lg font-bold text-[var(--pro-text)]">{bundle.label}</p>
                <p className="text-xs text-ink-secondary">{bundle.blurb}</p>
              </div>
              <button
                type="button"
                onClick={() => void buy(bundle.id, bundle.priceCents)}
                disabled={paused || pending !== null}
                aria-label={
                  paused
                    ? `${bundle.label}: ${purchaseLock?.label}`
                    : `Buy ${bundle.label} for ${formatPrice(bundle.priceCents)}`
                }
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--pro-action-bg)] px-3 py-2 text-sm font-bold text-[var(--pro-action-text)] ring-1 ring-inset ring-[var(--pro-action-border)] transition-colors hover:bg-[var(--pro-action-hover)] disabled:opacity-50"
              >
                {pending === bundle.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : null}
                {purchaseLock ? purchaseLock.label : formatPrice(bundle.priceCents)}
              </button>
            </li>
          ))}
        </ul>
      </section>
      {isPro ? null : <ProCard />}
      <section
        aria-label="Gift PRO"
        className="flex items-center gap-3 rounded-2xl border border-amber-400/25 bg-amber-400/[0.06] p-3"
      >
        <span
          aria-hidden
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 ring-1 ring-inset ring-amber-400/30"
        >
          <Gift className="h-5 w-5 text-amber-500" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-bold text-[var(--pro-text)]">Gift PRO to a friend</p>
          <p className="text-xs text-ink-secondary">1 to 12 months, one-time payment.</p>
        </div>
        <button
          type="button"
          onClick={() => setGifting(true)}
          disabled={paused}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--pro-action-bg)] px-3 py-2 text-sm font-bold text-[var(--pro-action-text)] ring-1 ring-inset ring-[var(--pro-action-border)] transition-colors hover:bg-[var(--pro-action-hover)] disabled:opacity-50"
        >
          {purchaseLock ? purchaseLock.label : 'Gift'}
        </button>
      </section>
    </ModalShell>
  );
}
