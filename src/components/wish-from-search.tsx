'use client';

/**
 * components/wish-from-search.tsx
 * ---------------------------------------------------------------------------
 * What a search at the auctions finds when nobody is selling: the cards of that
 * name, each with a button to wish for it. A wished card rings when a copy
 * comes up for sale, so the search is not a dead end.
 */

import { useEffect, useState } from 'react';
import { Heart } from 'lucide-react';

import {
  errorMessage,
  getCatalogue,
  listWishlist,
  unwantWishlistCard,
  wantWishlistCard,
  type PurchasedCard,
} from '@/lib/api-client';
import type { RarityTier } from '@/lib/scoring';
import { ChatCardTile } from './chat-card';
import { useToast } from './toast-provider';

/** Two rows of two on a phone, one row elsewhere. */
const SHOWN = 4;

export function WishFromSearch({
  query,
  rarity,
  playerId,
}: {
  query: string;
  rarity: RarityTier | null;
  playerId: string;
}) {
  const { notify } = useToast();
  const [cards, setCards] = useState<PurchasedCard[]>([]);
  const [wished, setWished] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setCards([]);
    // Without an answer the page simply says that nothing is for sale.
    void Promise.all([
      getCatalogue({ q: query, rarity, sort: 'best', limit: SHOWN, suggest: false }),
      listWishlist(playerId, { q: query }).catch(() => ({ cards: [] })),
    ])
      .then(([found, wishlist]) => {
        if (!current) return;
        setWished(new Set(wishlist.cards.map((card) => card.cardId)));
        setCards(found.cards);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [query, rarity, playerId]);

  async function toggle(card: PurchasedCard) {
    const wish = !wished.has(card.id);
    setBusy(card.id);
    try {
      await (wish ? wantWishlistCard(card.id) : unwantWishlistCard(card.id));
      setWished((now) => {
        const next = new Set(now);
        if (wish) next.add(card.id);
        else next.delete(card.id);
        return next;
      });
    } catch (cause) {
      notify(errorMessage(cause, 'Could not save your wishlist.'), 'error');
    } finally {
      setBusy(null);
    }
  }

  if (cards.length === 0) return null;
  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-secondary">
        Add a card to your wishlist to hear when someone sells it.
      </p>
      <ul className="flex flex-wrap justify-center gap-3" aria-label="Cards you can wish for">
        {cards.map((card) => {
          const on = wished.has(card.id);
          return (
            <li key={card.id} className="flex w-36 flex-col gap-2 sm:w-40">
              <ChatCardTile
                card={{ ...card, isSensitive: card.isSensitive === true }}
                className="grow"
              />
              <button
                type="button"
                className="btn-ghost w-full !px-2 !py-1.5 text-xs"
                aria-pressed={on}
                aria-label={
                  on
                    ? `Remove ${card.displayTitle} from your wishlist`
                    : `Add ${card.displayTitle} to your wishlist`
                }
                disabled={busy === card.id}
                onClick={() => void toggle(card)}
              >
                <Heart
                  className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400"
                  fill={on ? 'currentColor' : 'none'}
                  aria-hidden
                />
                {on ? 'On your wishlist' : 'Wishlist'}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
