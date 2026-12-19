'use client';

/**
 * components/profile-wishlist-tab.tsx
 * ---------------------------------------------------------------------------
 * A profile's public wishlist: article-level wants, newest first. Visitors
 * see what the player is hunting; the owner can remove entries in place and
 * manage them in bulk from Collection > Wishlist (adding happens from any
 * card's wishlist heart). Read one page at a time: a set adds hundreds of
 * rows in one tap.
 *
 * Reads the shareable server list (`GET /api/wishlist`), never the
 * device-local cache in `lib/card-details.ts`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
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

const PAGE_SIZE = 60;

export function ProfileWishlistTab({ userId, isSelf }: { userId: string; isSelf: boolean }) {
  const { notify } = useToast();
  const [cards, setCards] = useState<WishlistCardView[]>([]);
  const [username, setUsername] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setError(null);
    setIsLoading(true);
    try {
      const result = await listWishlist(userId, { limit: PAGE_SIZE });
      if (currentRequest !== requestId.current) return;
      setCards(result.cards);
      setTotal(result.total);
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

  async function loadMore() {
    if (loadingMore) return;
    const currentRequest = requestId.current;
    setLoadingMore(true);
    try {
      const result = await listWishlist(userId, { limit: PAGE_SIZE, offset: cards.length });
      if (currentRequest !== requestId.current) return;
      setCards((current) => {
        const seen = new Set(current.map((row) => row.wikiTitle));
        return [...current, ...result.cards.filter((row) => !seen.has(row.wikiTitle))];
      });
      setTotal(result.total);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load more of that wishlist.'));
    } finally {
      setLoadingMore(false);
    }
  }

  async function remove(row: WishlistCardView) {
    if (removing) return;
    setRemoving(row.wikiTitle);
    try {
      await unwantWishlistCard(null, row.wikiTitle);
      setCards((current) => current.filter((entry) => entry.wikiTitle !== row.wikiTitle));
      setTotal((current) => Math.max(0, current - 1));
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
            ? 'Use the heart on an unowned card to add it to your wishlist.'
            : `${username ?? 'This player'} has not added any cards to their wishlist.`
        }
      />
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">
        {total} wanted card{total === 1 ? '' : 's'}
        {isSelf ? (
          <>
            {' '}
            — visible to players viewing your profile.{' '}
            <Link href="/collection/wishlist" className="text-blue-400 hover:text-blue-300">
              Manage your wishlist
            </Link>
          </>
        ) : null}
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
      {cards.length < total ? (
        <div className="flex justify-center">
          <button
            type="button"
            className="btn-ghost"
            onClick={() => void loadMore()}
            disabled={loadingMore}
          >
            {loadingMore ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            Show more ({total - cards.length} left)
          </button>
        </div>
      ) : null}
    </div>
  );
}
