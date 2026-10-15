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
  compact = false,
}: {
  userCardId: string;
  title: string;
  isFavorite: boolean;
  onChanged?: (value: boolean) => void;
  /**
   * Dense variant for card headers: a smaller tap target that fits a
   * single-row header instead of floating over the artwork.
   */
  compact?: boolean;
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
          'flex items-center justify-center transition-transform hover:scale-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300',
          compact
            ? ['h-4 w-4', favorite ? 'text-amber-500' : 'text-slate-900/30']
            : [
                'h-8 w-8 rounded-full drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]',
                favorite ? 'text-amber-300' : 'text-amber-200',
              ],
        )}
      >
        {pending ? (
          <Loader2
            className={compact ? 'h-3 w-3 animate-spin' : 'h-4 w-4 animate-spin'}
            aria-hidden
          />
        ) : (
          <Star
            className={compact ? 'h-3.5 w-3.5' : 'h-7 w-7'}
            aria-hidden
            fill={favorite ? 'currentColor' : 'none'}
          />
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
