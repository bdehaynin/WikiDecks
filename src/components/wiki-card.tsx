import Image from 'next/image';
import { Puzzle, Shield, Star, Swords } from 'lucide-react';

import { cn } from '@/lib/cn';
import { RARITY_CODES, type RarityTier } from '@/lib/scoring';
import type { DisplayCard } from '@/lib/card-types';

/**
 * Saturated pastel skins per tier: the body carries a tinted tone, the
 * frame a strong saturated border, and the code pill a deep tone of the
 * same hue. Common runs cool mint; heat climbs the ladder to the
 * Legendary+ red edge. The artwork zone is full-bleed (image or neutral
 * fallback) while the content section below wears the pastel body.
 */
const CARD_SKIN: Record<RarityTier, CardSkin> = {
  COMMON: {
    body: 'bg-[#c8ecd6]',
    frame: 'border-[#4fae7c]',
    pill: 'bg-[#0b6b43] text-white',
    ink: 'text-slate-800',
  },
  PC: {
    body: 'bg-[#cfe4fa]',
    frame: 'border-[#5ea2e8]',
    pill: 'bg-[#175aae] text-white',
    ink: 'text-slate-800',
  },
  RARE: {
    body: 'bg-[#ddd5fa]',
    frame: 'border-[#9a7ff0]',
    pill: 'bg-[#4f33d8] text-white',
    ink: 'text-slate-800',
  },
  SUPER_RARE: {
    body: 'bg-[#f9cde8]',
    frame: 'border-[#ec7fbf]',
    pill: 'bg-[#b31e73] text-white',
    ink: 'text-slate-800',
  },
  ULTRA_RARE: {
    body: 'bg-[#ffe3ae]',
    frame: 'border-[#eda72e]',
    pill: 'bg-[#8a5600] text-white',
    ink: 'text-slate-800',
  },
  LEGENDARY: {
    body: 'bg-[#ffdd94]',
    frame: 'border-[#e29a12]',
    pill: 'bg-[#7c5200] text-white',
    ink: 'text-slate-900',
  },
  LEGENDARY_PLUS: {
    body: 'bg-[#ffd68a]',
    frame: 'border-[#ff2d55]',
    pill: 'bg-[#b30f31] text-white',
    ink: 'text-slate-900',
  },
};

interface CardSkin {
  body: string;
  frame: string;
  pill: string;
  ink: string;
}

/**
 * Pastel skin lookup, shared with the step-by-step reveal card so both
 * faces stay in sync when tiers change.
 */
export function cardSkin(rarity: RarityTier): CardSkin {
  return CARD_SKIN[rarity];
}

/**
 * Artwork anchor for card faces, matching the original game: portraits and
 * subjects sit high in Wikipedia images, so `center 28%` keeps faces in
 * frame where `center` decapitates them.
 */
export const ARTWORK_POSITION = 'center 28%';

interface WikiCardProps {
  card: DisplayCard;
  /** Adds a hover-lift and scales the artwork. */
  interactive?: boolean;
  className?: string;
  /** Reveal animation, applied when a pack is opened. */
  revealDelayMs?: number;
  /**
   * Top-right corner action (e.g. the collection's favourite toggle).
   * Defaults to a static star reflecting `card.isFavorite`.
   */
  action?: React.ReactNode;
}

/**
 * A single playable card, styled like the physical collectible: full-bleed
 * artwork (~40% of the face) with the rarity code and star overlaid, then a
 * pastel content section with centered title, short extract, category pills,
 * a divider, and a compact red-ATK / blue-DEF footer.
 *
 * Server component by default: it renders inside the app router's server
 * tree, so `next/image` optimisation and the RSC payload both work without
 * shipping any client JavaScript for the card itself. Pass `action` for an
 * interactive corner (the caller owns the client boundary).
 */
export function WikiCard({
  card,
  interactive = true,
  className,
  revealDelayMs,
  action,
}: WikiCardProps) {
  const skin = CARD_SKIN[card.rarity];
  const categories = card.categories.slice(0, 3);

  return (
    <article
      style={
        // Stagger pack reveals by passing an increasing delay per card.
        revealDelayMs !== undefined ? { animationDelay: `${revealDelayMs}ms` } : undefined
      }
      className={cn(
        'group flex flex-col overflow-hidden rounded-2xl border-2 shadow-card',
        skin.body,
        skin.frame,
        interactive && 'transition-transform hover:-translate-y-1',
        revealDelayMs !== undefined && 'animate-reveal-card',
        className,
      )}
    >
      {/* Artwork zone, full-bleed with overlaid header. ~35-40% of the face. */}
      <div className="relative aspect-[8/3] w-full overflow-hidden bg-white/40">
        {card.imageUrl ? (
          <Image
            src={card.imageUrl}
            alt={card.displayTitle}
            fill
            sizes="(max-width: 640px) 90vw, (max-width: 1024px) 45vw, 300px"
            style={{ objectPosition: ARTWORK_POSITION }}
            className="object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <ArtworkFallback label={card.displayTitle} />
        )}

        <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2">
          <span
            className={cn(
              'rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums shadow-sm',
              skin.pill,
            )}
            title={card.rarityLabel}
          >
            {RARITY_CODES[card.rarity]}
          </span>
          {action ?? <CornerStar active={card.isFavorite} label={card.displayTitle} />}
        </div>
      </div>

      {/* Content section on the pastel body. */}
      <div className="flex flex-1 flex-col px-3 pb-3 pt-2">
        <h3 className={cn('line-clamp-1 text-center text-sm font-bold leading-snug', skin.ink)}>
          {card.displayTitle}
        </h3>
        {card.snippet ? (
          <p className="mt-1 line-clamp-2 min-h-[2rem] px-0.5 text-center text-[11px] leading-snug text-slate-700">
            {card.snippet}
          </p>
        ) : null}

        {categories.length > 0 ? (
          <ul className="mt-1.5 flex flex-wrap justify-center gap-1">
            {categories.map((category) => (
              <li
                key={category}
                className="max-w-[9rem] truncate rounded-full bg-white/60 px-2 py-0.5 text-[10px] font-medium text-slate-700"
                title={category}
              >
                {category}
              </li>
            ))}
          </ul>
        ) : null}

        <hr className="mx-0.5 mb-1.5 mt-2 border-black/15" />

        <div className="mt-auto flex items-center justify-between px-1 pb-0.5 font-mono text-xs font-bold tabular-nums">
          <span
            className="inline-flex items-center gap-1 text-red-600"
            title={`Attack ${card.atk}`}
          >
            <Swords className="h-3.5 w-3.5" aria-hidden fill="currentColor" />
            {card.atk}
          </span>
          <span
            className="inline-flex items-center gap-1 text-blue-700"
            title={`Defense ${card.def}`}
          >
            <Shield className="h-3.5 w-3.5" aria-hidden fill="currentColor" />
            {card.def}
          </span>
        </div>
      </div>
    </article>
  );
}

/**
 * Neutral puzzle-piece fallback shared by both card faces when Wikipedia
 * has no artwork for the article.
 */
export function ArtworkFallback({ label }: { label: string }) {
  return (
    <div
      aria-label={`No artwork available for ${label}`}
      role="img"
      className="flex h-full items-center justify-center bg-gradient-to-br from-slate-200 via-slate-100 to-slate-300"
    >
      <Puzzle className="h-14 w-14 text-slate-400" strokeWidth={1.5} aria-hidden />
    </div>
  );
}

/** Static favourite star shown when the caller passes no `action`. */
function CornerStar({ active, label }: { active: boolean; label: string }) {
  return (
    <span
      role="img"
      aria-label={active ? `Favourited: ${label}` : `Not favourited: ${label}`}
      title={active ? 'Favourited' : 'Not favourited'}
      className="rounded-md bg-white/70 p-1 shadow-sm backdrop-blur-sm"
    >
      <Star
        className={cn('h-4 w-4', active ? 'text-amber-500' : 'text-slate-900/30')}
        aria-hidden
        fill={active ? 'currentColor' : 'none'}
      />
    </span>
  );
}
