'use client';

import Link from 'next/link';
import { useState } from 'react';

import { usePurchaseLock } from './price-provider';
import { WikicoinStoreModal } from './wikicoin-store-modal';

const STYLE = 'whitespace-nowrap font-semibold text-ink-accent underline';

/**
 * Beside every "not enough WikiCoins": the store. While this visitor cannot buy (sales paused, or
 * a blocked country) every button in there is greyed out, so the link leads to the quests instead.
 * `asButton`: the main button of a window whose purchase the player cannot pay for.
 */
export function NeedCoinsLink({ asButton = false }: { asButton?: boolean }) {
  const style = asButton ? 'btn-primary' : STYLE;
  const purchaseLock = usePurchaseLock();
  const [storeOpen, setStoreOpen] = useState(false);

  if (purchaseLock) {
    return (
      <Link href="/rewards" className={style}>
        Earn WikiCoins
      </Link>
    );
  }
  return (
    // Taps in the store would otherwise also reach the pack or window this link sits in.
    <span onClick={(event) => event.stopPropagation()}>
      <button
        type="button"
        onClick={() => setStoreOpen(true)}
        aria-haspopup="dialog"
        className={style}
      >
        Buy WikiCoins
      </button>
      {storeOpen ? <WikicoinStoreModal onClose={() => setStoreOpen(false)} /> : null}
    </span>
  );
}
