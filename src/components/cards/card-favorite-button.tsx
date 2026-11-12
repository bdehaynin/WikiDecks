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
      className={cn(
        'flex h-[clamp(20px,16cqw,30px)] w-[clamp(20px,16cqw,30px)] items-center justify-center rounded-full bg-slate-950/50 shadow-sm ring-1 ring-white/15 transition-transform hover:scale-110 hover:bg-slate-950/65 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300',
        favorite ? 'text-amber-300' : 'text-amber-100',
      )}
    >
      {pending ? (
        <Loader2
          className="h-[clamp(10px,8cqw,14px)] w-[clamp(10px,8cqw,14px)] animate-spin"
          aria-hidden
        />
      ) : (
        <Star
          className="h-[clamp(12px,9.5cqw,17px)] w-[clamp(12px,9.5cqw,17px)]"
          aria-hidden
          fill={favorite ? 'currentColor' : 'none'}
        />
      )}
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
      title={favorite ? 'Remove favorite' : 'Mark as favorite'}
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400',
        favorite
          ? 'border-transparent bg-amber-500 text-slate-950'
          : 'border-amber-500/40 bg-transparent text-amber-600 hover:bg-amber-500/10 dark:border-amber-400/30 dark:text-amber-300 dark:hover:bg-amber-400/10',
      )}
    >
      {pending ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
      ) : (
        <Star className="h-3.5 w-3.5" aria-hidden fill={favorite ? 'currentColor' : 'none'} />
      )}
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
