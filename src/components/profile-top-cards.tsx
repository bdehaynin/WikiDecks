'use client';

/**
 * components/profile-top-cards.tsx
 * ---------------------------------------------------------------------------
 * The rarest cards of a player who has not picked a showcase, so a visitor
 * sees cards on the profile instead of an empty frame.
 */

import { useEffect, useState } from 'react';

import {
  getPublicInventory,
  toDisplayCardFromInventory,
  type PublicInventoryCard,
} from '@/lib/api-client';
import { cardNeighbours } from '@/lib/card-neighbours';

import { PlayerCardWindow } from './player-card-window';
import { WikiCard } from './wiki-card';

const SHOWN = 4;

export function ProfileTopCards({
  userId,
  tradeWith = null,
  onSeeAll,
}: {
  userId: string;
  /** The player's name when they are a friend: their cards can then be asked for. */
  tradeWith?: string | null;
  onSeeAll: () => void;
}) {
  const [cards, setCards] = useState<PublicInventoryCard[]>([]);
  const [details, setDetails] = useState<PublicInventoryCard | null>(null);

  useEffect(() => {
    let cancelled = false;
    setCards([]);
    // Twice as many as shown, because a shiny copy is a pile of its own.
    getPublicInventory(userId, { sort: 'rarity', limit: 8, piles: true, facets: false }).then(
      (result) => {
        if (cancelled) return;
        const seen = new Set<string>();
        setCards(
          result.cards
            .filter((card) => !seen.has(card.card.id) && seen.add(card.card.id))
            .slice(0, SHOWN),
        );
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (cards.length === 0) return null;
  return (
    <section className="panel space-y-3 p-4" aria-label="Top cards">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-ink">Top cards</h3>
        <button
          type="button"
          onClick={onSeeAll}
          className="tap-area relative text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-300"
        >
          See all
        </button>
      </div>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:max-w-4xl">
        {cards.map((card) => (
          <li key={card.userCardId} className="min-w-0">
            <WikiCard card={toDisplayCardFromInventory(card)} onSelect={() => setDetails(card)} />
          </li>
        ))}
      </ul>
      {details ? (
        <PlayerCardWindow
          card={details}
          userId={userId}
          tradeWith={tradeWith}
          onClose={() => setDetails(null)}
          neighbours={cardNeighbours(
            cards,
            (card) => card.userCardId === details.userCardId,
            setDetails,
          )}
        />
      ) : null}
    </section>
  );
}
