import { useEffect, useId, useRef, useState } from 'react';

import { cn } from '@/lib/cn';

// A slim five-point star (inner radius ~42% of the outer one), finer than the
// stock icon so it reads as a jewel on the card rather than a sticker.
const STAR_PATH =
  'M12 2.4L14.53 9.12L21.7 9.45L16.09 13.93L18 20.85L12 16.9L6 20.85L7.91 13.93L2.3 9.45L9.47 9.12Z';

/**
 * The favourite star used everywhere a copy can be favourited: a thin gold
 * outline when off, filled with gold when on. `onArt` adds a faint dark halo
 * so the thin outline stays legible over bright card artwork.
 */
export function FavoriteStar({
  filled,
  onArt = false,
  className,
}: {
  filled: boolean;
  onArt?: boolean;
  className?: string;
}) {
  // useId output contains characters that break `url(#...)` references.
  const gradientId = `wd-fav-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      focusable="false"
      data-filled={filled ? 'true' : 'false'}
      className={cn('shrink-0 overflow-visible', className)}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0%" stopColor="#fef3c7" />
          <stop offset="45%" stopColor="#fcd34d" />
          <stop offset="100%" stopColor="#d97706" />
        </linearGradient>
      </defs>
      {onArt && !filled ? (
        <path
          d={STAR_PATH}
          fill="none"
          stroke="rgb(15 23 42 / 0.3)"
          strokeWidth={2.6}
          strokeLinejoin="round"
        />
      ) : null}
      <path
        d={STAR_PATH}
        fill={filled ? `url(#${gradientId})` : 'none'}
        stroke={filled ? '#f59e0b' : 'currentColor'}
        strokeWidth={filled ? 1.1 : 1.5}
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Classes for the bare star button that sits in a card's top-right corner,
 * across from the rarity badge. No bubble: the tap target is a transparent
 * square larger than the star, pulled into the corner by negative margins.
 */
export const FAVORITE_CORNER_BUTTON_CLASS =
  'tap-area group/fav relative -mr-[clamp(4px,3cqw,7px)] -mt-[clamp(4px,3cqw,7px)] flex h-[clamp(26px,19cqw,36px)] w-[clamp(26px,19cqw,36px)] shrink-0 items-center justify-center rounded-full text-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-amber-300 disabled:cursor-wait';

/** Star size inside {@link FAVORITE_CORNER_BUTTON_CLASS}. */
export const FAVORITE_CORNER_STAR_CLASS =
  'h-[clamp(14px,10.5cqw,20px)] w-[clamp(14px,10.5cqw,20px)] drop-shadow-[0_1px_1.5px_rgb(0_0_0/0.55)]';

/**
 * {@link FavoriteStar} that pops, with a thin gold ring, when it turns on
 * after the first render (a fresh list never animates).
 */
export function AnimatedFavoriteStar({
  filled,
  onArt,
  className,
}: {
  filled: boolean;
  onArt?: boolean;
  className?: string;
}) {
  const [pops, setPops] = useState(0);
  const previous = useRef(filled);
  useEffect(() => {
    if (filled && !previous.current) setPops((count) => count + 1);
    previous.current = filled;
  }, [filled]);
  return (
    <span className="relative inline-flex items-center justify-center">
      {pops > 0 && filled ? (
        <span
          key={`burst-${pops}`}
          aria-hidden
          className="pointer-events-none absolute inset-[-35%] rounded-full border border-amber-300/80 opacity-0 motion-safe:animate-favorite-burst"
        />
      ) : null}
      <span
        key={`star-${pops}`}
        className={cn(
          'inline-flex transition-transform duration-150 motion-safe:group-hover/fav:scale-110',
          pops > 0 && filled && 'motion-safe:animate-favorite-pop',
        )}
      >
        <FavoriteStar filled={filled} onArt={onArt} className={className} />
      </span>
    </span>
  );
}
