'use client';

/**
 * components/profile-wishlist-tab.tsx
 * ---------------------------------------------------------------------------
 * A profile's public wishlist: article-level wants, newest first. Visitors
 * see what the player is hunting; the owner can remove entries in place
 * (adding happens from any card's wishlist heart).
 *
 * Reads the shareable server list (`GET /api/wishlist`), never the
 * device-local cache in `lib/card-details.ts`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Heart, Loader2, X } from 'lucide-react';

import {
  errorMessage,
  listWishlist,
  toDisplayCardFromWishlist,
  unwantWishlistCard,
  type WishlistCardView,
} from '@/lib/api-client';

import { useToast } from './toast-provider';
import { WikiCard } from './wiki-card';
import { EmptyState } from './empty-state';
import { cardGridClassName } from './card-grid-size';

export function ProfileWishlistTab({ userId, isSelf }: { userId: string; isSelf: boolean }) {
  const { notify } = useToast();
  const [cards, setCards] = useState<WishlistCardView[]>([]);
  const [username, setUsername] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setError(null);
    setIsLoading(true);
    try {
      const result = await listWishlist(userId);
      if (currentRequest !== requestId.current) return;
      setCards(result.cards);
      setUsername(result.user.username);
    } catch (cause) {
      if (currentRequest === requestId.current) {
        setError(errorMessage(cause, 'Could not load that wishlist.'));
      }
    } finally {
      if (currentRequest === requestId.current) setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void load();
    const generation = requestId.current;
    return () => {
      requestId.current = generation + 1;
    };
  }, [load]);

  async function remove(row: WishlistCardView) {
    if (removing) return;
    setRemoving(row.wikiTitle);
    try {
      await unwantWishlistCard(null, row.wikiTitle);
      setCards((current) => current.filter((entry) => entry.wikiTitle !== row.wikiTitle));
    } catch (cause) {
      notify(errorMessage(cause, 'Could not update your wishlist.'));
    } finally {
      setRemoving(null);
    }
  }

  if (isLoading) {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Loading wishlist</span>
      </div>
    );
  }

  if (error) {
    return (
      <p
        role="alert"
        className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
      >
        {error}
      </p>
    );
  }

  if (cards.length === 0) {
    return (
      <EmptyState
        icon={<Heart className="h-9 w-9 text-slate-600" aria-hidden />}
        title="Wishlist is empty"
        description={
          isSelf
            ? 'Use the star on an unowned card to add it to your wishlist.'
            : `${username ?? 'This player'} has not added any cards to their wishlist.`
        }
      />
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">
        {cards.length} wanted card{cards.length === 1 ? '' : 's'}
        {isSelf ? ' — visible to players viewing your profile.' : null}
      </p>
      <ul className={cardGridClassName('medium')}>
        {cards.map((row) => (
          <li key={row.cardId} className="relative">
            {row.playable === false ? (
              <a
                href={row.pageUrl}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-36 items-center justify-center rounded-2xl border border-surface-border bg-surface-raised px-4 py-6 text-center text-sm font-semibold text-ink transition-colors hover:border-blue-400/50"
              >
                {row.displayTitle}
              </a>
            ) : (
              <WikiCard card={toDisplayCardFromWishlist(row)} size="md" gridDensity="medium" />
            )}
            {isSelf ? (
              <button
                type="button"
                onClick={() => void remove(row)}
                disabled={removing !== null}
                aria-label={`Remove ${row.displayTitle} from your wishlist`}
                title="Remove from wishlist"
                className="absolute right-2 top-2 rounded-lg bg-black/70 p-1.5 text-slate-300 ring-1 ring-white/20 transition-colors hover:bg-black/90 hover:text-white disabled:opacity-50"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
