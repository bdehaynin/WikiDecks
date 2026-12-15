'use client';

/**
 * components/shop-view.tsx
 * ---------------------------------------------------------------------------
 * Cosmetics store: preview mats and room backgrounds, buy with coins or
 * Stripe, equip into the pack reveal.
 *
 * Money decisions are server-side: coin prices deduct atomically with the
 * grant, real-money items redirect to a Stripe Checkout whose webhook grants
 * ownership. The reveal reads the equipped ids from the same endpoint, so
 * the shop preview and the stage cannot disagree about what is owned.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Check, CreditCard, Crown, Loader2, LogIn, Store } from 'lucide-react';

import { backgroundById, matById } from '@/lib/cosmetics';
import { PURCHASES_PAUSED_LABEL, purchasesPaused } from '@/lib/purchases';
import {
  ApiError,
  buyCosmetic,
  equipCosmetic,
  errorMessage,
  getCosmetics,
  type CosmeticStoreItem,
} from '@/lib/api-client';
import { CurrencySelector, usePrices } from './price-provider';
import { formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { WikicoinIcon } from './wikicoin-icon';

/** Server style keys map onto the client-side class sets by suffix. */
function previewClasses(item: CosmeticStoreItem): string {
  if (item.slot === 'mat') return matById(item.id.replace(/^mat-/, '')).surface;
  return backgroundById(item.id.replace(/^room-/, '')).backdrop;
}

function priceLabel(item: CosmeticStoreItem, formatPrice: (cents: number) => string): string {
  if ((item.priceCoins ?? 0) > 0) return formatWikicoins(item.priceCoins ?? 0);
  if ((item.priceCents ?? 0) > 0) return formatPrice(item.priceCents ?? 0);
  return 'Free';
}

export function ShopView() {
  const { data: session, status } = useSession();
  const { setCoins, isPro } = usePlayer();
  const { notify } = useToast();
  const { chargeFor } = usePrices();

  const [items, setItems] = useState<CosmeticStoreItem[] | null>(null);
  const [equipped, setEquipped] = useState<{ matId: string | null; roomBgId: string | null }>({
    matId: null,
    roomBgId: null,
  });
  const [busy, setBusy] = useState<string | null>(null);

  const isSignedIn = Boolean(session?.user);

  const load = useCallback(async () => {
    try {
      const state = await getCosmetics();
      setItems(state.items);
      setEquipped(state.equipped);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load the shop.'));
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  async function buy(item: CosmeticStoreItem) {
    if (busy) return;
    setBusy(`buy:${item.id}`);
    try {
      const result = await buyCosmetic(
        item.id,
        (item.priceCents ?? 0) > 0 ? chargeFor(item.priceCents ?? 0) : undefined,
      );
      if (result.url) {
        window.location.href = result.url;
        return;
      }
      if (typeof result.coinsRemaining === 'number') setCoins(result.coinsRemaining);
      notify(`${item.name} is yours.`, 'success');
      await load();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not complete the purchase.'));
    } finally {
      setBusy(null);
    }
  }

  async function equip(item: CosmeticStoreItem) {
    if (busy || !item.slot) return;
    setBusy(`equip:${item.id}`);
    try {
      await equipCosmetic(item.slot, item.id);
      setEquipped((current) =>
        item.slot === 'mat' ? { ...current, matId: item.id } : { ...current, roomBgId: item.id },
      );
      notify(`${item.name} equipped.`, 'success');
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.status === 403
          ? errorMessage(cause, 'That cosmetic needs PRO or a purchase first.')
          : errorMessage(cause, 'Could not equip.');
      notify(message);
    } finally {
      setBusy(null);
    }
  }

  if (status === 'loading' || items === null) {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Loading the shop</span>
      </div>
    );
  }

  const mats = items.filter((item) => item.slot === 'mat');
  const rooms = items.filter((item) => item.slot === 'room');

  return (
    <div className="space-y-8">
      <CurrencySelector />
      {!isSignedIn ? (
        <div className="panel flex flex-col items-center gap-3 px-6 py-8 text-center">
          <Store className="h-8 w-8 text-slate-600" aria-hidden />
          <p className="max-w-md text-sm text-ink-muted">
            Browsing as a guest - sign in to buy and equip cosmetics.
          </p>
          <Link href="/login?callbackUrl=/shop" className="btn-primary">
            <LogIn className="h-4 w-4" aria-hidden />
            Sign in
          </Link>
        </div>
      ) : null}

      <ShopSection
        title="Play mats"
        items={mats}
        equippedId={equipped.matId}
        isPro={isPro}
        busy={busy}
        signedIn={isSignedIn}
        onBuy={buy}
        onEquip={equip}
      />
      <ShopSection
        title="Room backgrounds"
        items={rooms}
        equippedId={equipped.roomBgId}
        isPro={isPro}
        busy={busy}
        signedIn={isSignedIn}
        onBuy={buy}
        onEquip={equip}
      />
    </div>
  );
}

function ShopSection({
  title,
  items,
  equippedId,
  isPro,
  busy,
  signedIn,
  onBuy,
  onEquip,
}: {
  title: string;
  items: CosmeticStoreItem[];
  equippedId: string | null;
  isPro: boolean;
  busy: string | null;
  signedIn: boolean;
  onBuy: (item: CosmeticStoreItem) => void;
  onEquip: (item: CosmeticStoreItem) => void;
}) {
  const { formatPrice } = usePrices();
  return (
    <section aria-label={title} className="space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-ink-muted">{title}</h2>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((item) => {
          const equipped = equippedId === item.id;
          const busyBuy = busy === `buy:${item.id}`;
          const busyEquip = busy === `equip:${item.id}`;
          // Coin items stay on sale; only real-money ones are paused.
          const unavailable =
            purchasesPaused() && item.priceCoins == null && (item.priceCents ?? 0) > 0;
          return (
            <li key={item.id} className="panel flex flex-col p-4">
              <div
                aria-hidden
                className={cn('h-20 rounded-lg ring-1 ring-surface-border', previewClasses(item))}
              />
              <div className="mt-3 flex min-w-0 flex-1 flex-col">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                  <span className="truncate">{item.name}</span>
                  {item.isProExclusive ? (
                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-400/10 px-1.5 py-px text-[10px] font-bold uppercase tracking-wider text-amber-700 ring-1 ring-inset ring-amber-400/30 dark:text-amber-300">
                      <Crown className="h-2.5 w-2.5" aria-hidden />
                      Pro
                    </span>
                  ) : null}
                </h3>
                <p className="mt-0.5 line-clamp-2 min-h-[2rem] text-xs text-slate-500">
                  {item.description}
                </p>
                <p className="mt-1 font-mono text-sm tabular-nums text-amber-700 dark:text-amber-300">
                  {priceLabel(item, formatPrice)}
                </p>
                <div className="mt-3 flex gap-2">
                  {equipped ? (
                    <span className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-500/30 dark:text-emerald-300">
                      <Check className="h-3.5 w-3.5" aria-hidden />
                      Equipped
                    </span>
                  ) : (
                    <>
                      {item.owned ? (
                        <button
                          type="button"
                          onClick={() => onEquip(item)}
                          disabled={busy !== null}
                          className="btn-ghost flex-1"
                        >
                          {busyEquip ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                          ) : null}
                          Equip
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onBuy(item)}
                          disabled={unavailable || busy !== null || !signedIn}
                          title={!signedIn && !unavailable ? 'Sign in to buy' : undefined}
                          className="btn-primary flex-1"
                        >
                          {(item.priceCents ?? 0) > 0 ? (
                            <CreditCard className="h-4 w-4" aria-hidden />
                          ) : (
                            <WikicoinIcon />
                          )}
                          {unavailable
                            ? PURCHASES_PAUSED_LABEL
                            : busyBuy
                              ? 'Working…'
                              : `Buy · ${priceLabel(item, formatPrice)}`}
                        </button>
                      )}
                    </>
                  )}
                </div>
                {!isPro && item.isProExclusive ? (
                  <p className="mt-1.5 text-center text-[11px] text-slate-500">
                    PRO members only.{' '}
                    <Link
                      href="/pro"
                      className="text-amber-700 hover:text-amber-200 dark:text-amber-300"
                    >
                      Upgrade
                    </Link>
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
