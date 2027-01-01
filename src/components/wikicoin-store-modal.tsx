'use client';

/**
 * components/wikicoin-store-modal.tsx
 * ---------------------------------------------------------------------------
 * The store popup opened from the balance chip at the top right: buy
 * WikiCoins, or subscribe to PRO. Prices are the exact amounts charged (see
 * `lib/local-prices.ts`), PRO included. Purchases hand off to Stripe
 * Checkout exactly like the settings page does.
 */

import { useSession } from 'next-auth/react';
import Link from 'next/link';
import { useState } from 'react';
import { History } from 'lucide-react';

import { errorMessage, startCheckout } from '@/lib/api-client';
import { COIN_BUNDLES } from '@/lib/products';

import { CoinHistory } from './coin-history';
import { GiftProModal } from './gift-pro-modal';
import { ModalShell } from './modal-shell';
import { usePlayer } from './player-provider';
import { usePrices, usePurchaseLock } from './price-provider';
import { ProCard } from './pro-card';
import { CoinBundleRows, GiftProOffer, useFirstPurchase } from './store-offers';
import { useToast } from './toast-provider';
import { WikicoinIcon } from './wikicoin-icon';

export function WikicoinStoreModal({ onClose }: { onClose: () => void }) {
  const { chargeFor } = usePrices();
  const { isPro } = usePlayer();
  const { status } = useSession();
  const { notify } = useToast();
  const purchaseLock = usePurchaseLock();
  const firstPurchase = useFirstPurchase();
  const [pending, setPending] = useState<string | null>(null);
  const [gifting, setGifting] = useState(false);
  const [history, setHistory] = useState(false);

  async function buy(bundleId: string, priceCents: number) {
    if (pending) return;
    setPending(bundleId);
    try {
      const session = await startCheckout('coins', bundleId, undefined, chargeFor(priceCents));
      if (!session.url)
        throw new Error(
          'The payment page did not open. You have not been charged. Please try again.',
        );
      window.location.href = session.url;
    } catch (cause) {
      notify(errorMessage(cause, 'Checkout failed. Please try again.'));
      setPending(null);
    }
  }

  const bundles = COIN_BUNDLES;

  if (gifting) return <GiftProModal onClose={onClose} />;
  if (history) {
    return (
      <ModalShell title="WikiCoins history" onClose={onClose}>
        <CoinHistory />
      </ModalShell>
    );
  }

  return (
    <ModalShell title="Store" onClose={onClose}>
      <section aria-label="Buy WikiCoins" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--pro-text)]">
            <WikicoinIcon />
            Buy WikiCoins
          </h3>
          {status === 'authenticated' && (
            <button
              type="button"
              onClick={() => setHistory(true)}
              className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-ink-accent transition-colors hover:bg-surface-raised"
            >
              <History className="h-4 w-4" aria-hidden />
              Your history
            </button>
          )}
        </div>
        <p className="text-sm leading-relaxed text-ink-secondary">
          {purchaseLock ? (
            <>
              {purchaseLock.message}{' '}
              <Link
                href="/rewards"
                onClick={onClose}
                className="whitespace-nowrap font-semibold text-ink-accent underline"
              >
                Earn WikiCoins
              </Link>
            </>
          ) : (
            'Purchases are one-time and non-refundable.'
          )}
        </p>
        <CoinBundleRows
          bundles={bundles}
          firstPurchase={firstPurchase}
          pending={pending}
          onBuy={(bundle) => void buy(bundle.id, bundle.priceCents)}
        />
      </section>
      {isPro ? null : <ProCard />}
      <GiftProOffer onGift={() => setGifting(true)} />
    </ModalShell>
  );
}
