'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2, Star } from 'lucide-react';

import { errorMessage, setFavorite } from '@/lib/api-client';
import { cn } from '@/lib/cn';

/** Favorites apply to an owned copy, never to a public catalog card. */
export function CardFavoriteButton({
  userCardId,
  title,
  isFavorite,
  onChanged,
}: {
  userCardId: string;
  title: string;
  isFavorite: boolean;
  onChanged?: (value: boolean) => void;
}) {
  const [favorite, setFavoriteState] = useState(isFavorite);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  useEffect(() => setFavoriteState(isFavorite), [isFavorite, userCardId]);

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

  return (
    <span className="relative z-30">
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
        className={cn(
          'flex h-8 w-8 items-center justify-center rounded-full drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)] transition-transform hover:scale-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300',
          favorite ? 'text-amber-300' : 'text-amber-200',
        )}
      >
        {pending ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        ) : (
          <Star className="h-7 w-7" aria-hidden fill={favorite ? 'currentColor' : 'none'} />
        )}
      </button>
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
