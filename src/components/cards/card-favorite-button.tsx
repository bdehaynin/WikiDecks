'use client';

import { useEffect, useRef, useState } from 'react';

import { errorMessage, setFavorite } from '@/lib/api-client';
import { cn } from '@/lib/cn';

import {
  AnimatedFavoriteStar,
  FAVORITE_CORNER_BUTTON_CLASS,
  FAVORITE_CORNER_STAR_CLASS,
} from './favorite-star';

/** Favorites apply to an owned copy, never to a public catalog card. */
export function CardFavoriteButton({
  userCardId,
  title,
  isFavorite,
  onChanged,
  variant = 'icon',
}: {
  userCardId: string;
  title: string;
  isFavorite: boolean;
  onChanged?: (value: boolean) => void;
  /** `icon`: bare star for the card tile itself. `pill`: labeled control for
   * the details panel header. */
  variant?: 'icon' | 'pill';
}) {
  const [favorite, setFavoriteState] = useState(isFavorite);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  useEffect(() => setFavoriteState(isFavorite), [isFavorite, userCardId]);
  // The message sits on the card's artwork: take it away once it has been read.
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 5_000);
    return () => clearTimeout(timer);
  }, [error]);

  async function toggle() {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError(null);
    const next = !favorite;
    setFavoriteState(next);
    try {
      const result = await setFavorite(userCardId, next);
      setFavoriteState(result.isFavorite);
      onChanged?.(result.isFavorite);
    } catch (cause) {
      setFavoriteState(!next);
      setError(errorMessage(cause, 'Could not save favorite.'));
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  const iconButton = (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        void toggle();
      }}
      onKeyDown={(event) => event.stopPropagation()}
      disabled={pending}
      aria-pressed={favorite}
      aria-label={`${favorite ? 'Unfavorite' : 'Favorite'} ${title}`}
      title={favorite ? 'Remove favorite' : 'Mark as favorite'}
      aria-busy={pending || undefined}
      className={FAVORITE_CORNER_BUTTON_CLASS}
    >
      {/* The change is shown at once (optimistic), so no spinner replaces
          the star while it saves; it only dims a little. */}
      <span className={cn('inline-flex transition-opacity', pending && 'opacity-70')}>
        <AnimatedFavoriteStar filled={favorite} onArt className={FAVORITE_CORNER_STAR_CLASS} />
      </span>
    </button>
  );

  const pillButton = (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        void toggle();
      }}
      onKeyDown={(event) => event.stopPropagation()}
      disabled={pending}
      aria-pressed={favorite}
      aria-label={`${favorite ? 'Unfavorite' : 'Favorite'} ${title}`}
      aria-busy={pending || undefined}
      className={cn(
        'group/fav inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400 disabled:cursor-wait',
        favorite
          ? 'border-amber-400/60 bg-amber-400/15 text-amber-800 dark:border-amber-300/50 dark:bg-amber-300/10 dark:text-amber-200'
          : 'border-amber-500/40 bg-transparent text-amber-600 hover:bg-amber-500/10 dark:border-amber-400/30 dark:text-amber-300 dark:hover:bg-amber-400/10',
      )}
    >
      <span className={cn('inline-flex transition-opacity', pending && 'opacity-70')}>
        <AnimatedFavoriteStar filled={favorite} className="h-4 w-4" />
      </span>
      {favorite ? 'Favorited' : 'Favorite'}
    </button>
  );

  return (
    <span className="relative z-30">
      {variant === 'pill' ? pillButton : iconButton}
      {error ? (
        <span
          role="alert"
          className="absolute right-0 top-10 w-40 rounded-lg bg-red-950 p-2 text-xs text-red-100 shadow-lg"
        >
          {error}
        </span>
      ) : null}
    </span>
  );
}
