import Image from 'next/image';
import { Shield, Star, Swords } from 'lucide-react';

import { cn } from '@/lib/cn';
import { RARITY_CODES, type RarityTier } from '@/lib/scoring';
import type { DisplayCard } from '@/lib/card-types';

/**
 * Soft pastel card body per tier, mirroring the physical WikiDex cards: the
 * body carries a light tint, the frame a saturated border, and the code pill
 * a deep tone of the same hue. Common and Legendary+ sit at opposite ends
 * of the temperature ramp.
 */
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

const CARD_SKIN: Record<RarityTier, CardSkin> = {
  COMMON: {
    body: 'bg-[#d9f2e4]',
    frame: 'border-[#6fbf92]',
    pill: 'bg-[#0e7a4d] text-white',
    ink: 'text-slate-800',
  },
  PC: {
    body: 'bg-[#dcecfb]',
    frame: 'border-[#7fb5ef]',
    pill: 'bg-[#1d5fb8] text-white',
    ink: 'text-slate-800',
  },
  RARE: {
    body: 'bg-[#e7e1fb]',
    frame: 'border-[#a68ff1]',
    pill: 'bg-[#5b3df0] text-white',
    ink: 'text-slate-800',
  },
  SUPER_RARE: {
    body: 'bg-[#fbdcef]',
    frame: 'border-[#ef8fc6]',
    pill: 'bg-[#c2257f] text-white',
    ink: 'text-slate-800',
  },
  ULTRA_RARE: {
    body: 'bg-[#ffedc2]',
    frame: 'border-[#f0ad3c]',
    pill: 'bg-[#9a6200] text-white',
    ink: 'text-slate-800',
  },
  LEGENDARY: {
    body: 'bg-[#ffe6a8]',
    frame: 'border-[#e8a41f]',
    pill: 'bg-[#8a5a00] text-white',
    ink: 'text-slate-900',
  },
  LEGENDARY_PLUS: {
    body: 'bg-[#ffdf9e]',
    frame: 'border-[#ff2d55]',
    pill: 'bg-[#c21036] text-white',
    ink: 'text-slate-900',
  },
};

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
 * A single playable card, styled like the physical collectible: compact
 * vertical ratio, rarity-tinted body and frame, code pill top-left, star
 * top-right, artwork frame, centered title, category pills and a compact
 * ATK/DEF footer.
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
  const categories = card.categories.slice(0, 2);

  return (
    <article
      style={
        // Stagger pack reveals by passing an increasing delay per card.
        revealDelayMs !== undefined ? { animationDelay: `${revealDelayMs}ms` } : undefined
      }
      className={cn(
        'group flex flex-col rounded-2xl border-2 p-2 shadow-card',
        skin.body,
        skin.frame,
        interactive && 'transition-transform hover:-translate-y-1',
        revealDelayMs !== undefined && 'animate-reveal-card',
        className,
      )}
    >
      {/* Header: rarity code + favourite star. */}
      <div className="flex items-center justify-between px-0.5 pb-1.5">
        <span
          className={cn(
            'rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums',
            skin.pill,
          )}
          title={card.rarityLabel}
        >
          {RARITY_CODES[card.rarity]}
        </span>
        {action ?? <CornerStar active={card.isFavorite} label={card.displayTitle} />}
      </div>

      {/* Artwork frame, with a watermark fallback when Wikipedia has none. */}
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-white/50 ring-1 ring-black/10">
        {card.imageUrl ? (
          <Image
            src={card.imageUrl}
            alt={card.displayTitle}
            fill
            sizes="(max-width: 640px) 90vw, (max-width: 1024px) 45vw, 300px"
            className="object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div
            aria-hidden
            className="flex h-full items-center justify-center bg-gradient-to-br from-white/70 to-transparent"
          >
            <span className="flex h-14 w-14 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-violet-600 text-2xl font-bold text-white/90 shadow-card">
              W
            </span>
          </div>
        )}
      </div>

      {/* Title + categories. */}
      <h3
        className={cn(
          'mt-2 line-clamp-2 min-h-[2.5rem] text-center text-sm font-bold leading-snug',
          skin.ink,
        )}
      >
        {card.displayTitle}
      </h3>

      {categories.length > 0 ? (
        <ul className="mt-1 flex flex-wrap justify-center gap-1">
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

      {/* Compact footer: attack left, defence right. */}
      <div
        className={cn(
          'mt-auto flex items-center justify-between px-1 pb-0.5 pt-2 font-mono text-xs font-bold tabular-nums',
          skin.ink,
        )}
      >
        <span className="inline-flex items-center gap-1" title={`Attack ${card.atk}`}>
          <Swords className="h-3.5 w-3.5" aria-hidden />
          {card.atk}
        </span>
        <span className="inline-flex items-center gap-1" title={`Defense ${card.def}`}>
          <Shield className="h-3.5 w-3.5" aria-hidden />
          {card.def}
        </span>
      </div>
    </article>
  );
}

/** Static favourite star shown when the caller passes no `action`. */
function CornerStar({ active, label }: { active: boolean; label: string }) {
  return (
    <span
      role="img"
      aria-label={active ? `Favourited: ${label}` : `Not favourited: ${label}`}
      title={active ? 'Favourited' : 'Not favourited'}
      className={cn('rounded-md p-1', active ? 'text-amber-500' : 'text-slate-900/25')}
    >
      <Star className="h-4 w-4" aria-hidden fill={active ? 'currentColor' : 'none'} />
    </span>
  );
}
