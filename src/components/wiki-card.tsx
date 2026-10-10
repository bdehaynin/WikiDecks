'use client';

import { useState } from 'react';
import Image from 'next/image';
import { Eye, EyeOff, Puzzle, Shield, Star, Swords } from 'lucide-react';

import { cn } from '@/lib/cn';
import { RARITY_CODES, type RarityTier } from '@/lib/scoring';
import { hasHolographicBorder, STANDARD_VARIANT, type CardVariant } from '@/lib/cards/variants';
import { cardBackgroundUrl } from '@/lib/card-backgrounds';
import { HOLO_BORDER, rarityStyle } from '@/lib/rarity-styles';
import { useArtworkBlur } from '@/lib/settings';
import type { DisplayCard } from '@/lib/card-types';

/**
 * Saturated pastel skins per tier: the frame carries a strong saturated
 * border and the code pill a deep tone of the same hue. The body tint shows
 * only while the tier's PNG background (see `lib/card-backgrounds.ts`)
 * loads - text always renders white-on-scrim. Common runs cool mint; heat
 * climbs the ladder to the Legendary gold edge. Legendary+ breaks the scale:
 * an anthracite face with gold topographic lines and a gold badge.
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
    body: 'bg-[#16181d]',
    frame: 'border-[#d4af37]',
    pill: 'bg-[#d4af37] text-black',
    ink: 'text-slate-100',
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
  /**
   * Open the card details modal. When present the whole card becomes a
   * keyboard-operable button (Enter/Space) with a pointer cursor; when
   * absent the card stays a static article - server-render friendly.
   */
  onSelect?: (card: DisplayCard) => void;
  /**
   * Pull treatment. Defaults to the variant carried by the card itself
   * (fresh openings and owned copies) - standard printing otherwise.
   */
  variant?: CardVariant;
}

/**
 * A single playable card, styled like the physical collectible: full-bleed
 * artwork (~40% of the face) with the rarity code and star overlaid, then a
 * pastel content section with centered title, short extract, category pills,
 * a divider, and a compact red-ATK / blue-DEF footer.
 *
 * Server-render friendly by default (no handlers unless `onSelect` is
 * passed); the corner `action` slot keeps working either way because the
 * caller owns that client boundary.
 */
export function WikiCard({
  card,
  interactive = true,
  className,
  revealDelayMs,
  action,
  onSelect,
  variant,
}: WikiCardProps) {
  const skin = CARD_SKIN[card.rarity];
  const treatment = variant ?? card.variant ?? STANDARD_VARIANT;
  const selectable = typeof onSelect === 'function';

  // Full art spans the artwork across the whole face: the image becomes
  // the background and every glyph sits on a scrim, so contrast holds
  // (white on an 85%-black gradient foot clears WCAG AA) no matter how
  // bright the source photo is. Shiny inverts the photo and sweeps a foil
  // sheen across the frame; the two treatments compose freely.
  const fullArt = treatment.isFullArt;
  const shiny = treatment.isShiny;
  // Holographic border: full art, shiny, or base rarity SR and above. The
  // ring/shadow accent comes from the per-tier map; the shimmer sweep below
  // reuses the foil keyframes with the tier's own glow colour.
  const holo = hasHolographicBorder(card.rarity, treatment);
  // Moderation preference: blur flagged card photos until the player opts
  // out globally or peeks at this one ("Click to reveal" toggles per
  // card). The switch alone never blurs: `isSensitive` must also hold, so
  // ordinary artwork stays sharp when the toggle is on - and always when
  // it is off. The peek is a real button, so the selectable card's click
  // guard (`closest('button')`) keeps it from opening details.
  const [blurArtwork] = useArtworkBlur();
  const [revealed, setRevealed] = useState(false);
  const sensitive = card.isSensitive === true;
  const blurred = blurArtwork && sensitive && !revealed;

  return (
    <article
      style={
        // Stagger pack reveals by passing an increasing delay per card.
        revealDelayMs !== undefined ? { animationDelay: `${revealDelayMs}ms` } : undefined
      }
      onClick={
        selectable
          ? (event) => {
              // The corner action (favourite star, …) is its own button:
              // clicks there must not also open the details modal.
              if ((event.target as HTMLElement).closest('button')) return;
              onSelect(card);
            }
          : undefined
      }
      onKeyDown={
        selectable
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onSelect(card);
              }
            }
          : undefined
      }
      role={selectable ? 'button' : undefined}
      tabIndex={selectable ? 0 : undefined}
      aria-label={selectable ? `View details for ${card.displayTitle}` : undefined}
      title={selectable ? 'View details' : undefined}
      className={cn(
        'group relative flex aspect-[5/7] flex-col overflow-hidden rounded-2xl border-2 shadow-card',
        skin.body,
        skin.frame,
        shiny && 'ring-2 ring-fuchsia-300/70',
        holo && HOLO_BORDER[card.rarity],
        interactive && 'transition-transform hover:-translate-y-1',
        selectable &&
          'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400',
        revealDelayMs !== undefined && 'animate-reveal-card',
        className,
      )}
    >
      {/* Holographic shimmer sweep in the tier's glow colour (CSS var,
          so one overlay serves every tier); the ring/shadow accent on the
          frame comes from the per-tier map above. */}
      {holo ? (
        <div
          aria-hidden
          data-testid="holo-border"
          style={rarityStyle(card.rarity)}
          className="pointer-events-none absolute inset-0 z-10 rounded-2xl bg-[linear-gradient(115deg,transparent_30%,var(--rarity-glow)_50%,transparent_70%)] bg-[length:250%_100%] motion-safe:animate-foil"
        />
      ) : null}
      {/* Artwork viewport: 38% of the face (inside the 35-40% spec band),
          the full-bleed background for full-art printings. */}
      <div
        className={cn(
          'relative w-full shrink-0 overflow-hidden',
          fullArt ? 'absolute inset-0' : 'h-[38%]',
          card.rarity === 'LEGENDARY_PLUS' ? 'bg-black/60' : 'bg-white/40',
        )}
      >
        {card.imageUrl ? (
          <Image
            src={card.imageUrl}
            alt={card.displayTitle}
            fill
            sizes="(max-width: 640px) 90vw, (max-width: 1024px) 45vw, 300px"
            style={{ objectPosition: ARTWORK_POSITION }}
            className={cn(
              'object-cover transition-transform duration-300 group-hover:scale-105',
              shiny && '[filter:invert(1)_hue-rotate(180deg)]',
              blurred && 'scale-110 blur-md',
            )}
          />
        ) : (
          <ArtworkFallback label={card.displayTitle} />
        )}

        {fullArt ? (
          <div
            aria-hidden
            data-testid="full-art-scrim"
            className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/25"
          />
        ) : null}
        {card.rarity === 'LEGENDARY_PLUS' ? <LegendaryPlusTopo /> : null}
        {shiny ? (
          <div
            aria-hidden
            data-testid="shiny-foil"
            className="card-holo-foil-overlay pointer-events-none absolute inset-0 bg-[linear-gradient(115deg,transparent_30%,rgba(255,255,255,0.35)_45%,rgba(190,160,255,0.45)_50%,rgba(255,255,255,0.35)_55%,transparent_70%)] bg-[length:250%_100%] motion-safe:animate-foil"
          />
        ) : null}
        {blurArtwork && sensitive && card.imageUrl ? (
          <button
            type="button"
            onClick={() => setRevealed((value) => !value)}
            aria-pressed={revealed}
            title={revealed ? 'Blur this artwork again' : 'Reveal this artwork'}
            className="absolute bottom-2 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-medium text-white ring-1 ring-white/30 transition-colors hover:bg-black/85"
          >
            {revealed ? (
              <EyeOff className="h-3 w-3" aria-hidden />
            ) : (
              <Eye className="h-3 w-3" aria-hidden />
            )}
            {revealed ? 'Blur' : 'Click to reveal'}
          </button>
        ) : null}

        <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2">
          <span className="flex flex-wrap items-center gap-1">
            <span
              className={cn(
                'rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums shadow-sm',
                skin.pill,
              )}
              title={card.rarityLabel}
            >
              {RARITY_CODES[card.rarity]}
            </span>
            <VariantBadges treatment={treatment} />
          </span>
          {action ?? <CornerStar active={card.isFavorite} label={card.displayTitle} />}
        </div>
      </div>

      {/* Text & stats section: the remaining ~62% of the face, painted
          over the tier's PNG background (full art keeps its photo scrim
          instead). A 55%-black overlay plus white shadowed glyphs holds
          WCAG AA on every asset. */}
      {fullArt ? <div aria-hidden className="h-[38%] w-full" /> : null}
      <div
        data-testid="card-body"
        className={cn('relative flex flex-1 flex-col', fullArt && 'bg-transparent')}
        style={
          fullArt
            ? undefined
            : {
                backgroundImage: `url("${cardBackgroundUrl(card.rarity)}")`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
              }
        }
      >
        {fullArt ? null : (
          <div aria-hidden data-testid="card-body-scrim" className="absolute inset-0 bg-black/55" />
        )}
        <div className="relative flex flex-1 flex-col px-3 pb-3 pt-2">
          <h3 className="line-clamp-1 text-center text-sm font-bold leading-snug text-white [text-shadow:0_1px_8px_rgba(0,0,0,0.9)]">
            {card.displayTitle}
          </h3>
          {card.snippet ? (
            <p className="mt-1 line-clamp-3 min-h-[3.75rem] px-0.5 text-center text-[11px] leading-snug text-slate-200 [text-shadow:0_1px_6px_rgba(0,0,0,0.9)]">
              {card.snippet}
            </p>
          ) : null}

          {/* Raw Wikipedia categories stay in the data model (sets,
              search, quiz content) but off the physical card face. */}

          <hr className="mx-0.5 mb-1.5 mt-2 border-white/25" />

          <div className="mt-auto flex items-center justify-between px-1 pb-0.5 font-mono text-xs font-bold tabular-nums">
            <span
              className="inline-flex items-center gap-1 text-red-300 [text-shadow:0_1px_6px_rgba(0,0,0,0.9)]"
              title={`Attack ${card.atk}`}
            >
              <Swords className="h-3.5 w-3.5" aria-hidden fill="currentColor" />
              {card.atk}
            </span>
            <span
              className="inline-flex items-center gap-1 text-blue-300 [text-shadow:0_1px_6px_rgba(0,0,0,0.9)]"
              title={`Defense ${card.def}`}
            >
              <Shield className="h-3.5 w-3.5" aria-hidden fill="currentColor" />
              {card.def}
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}

/**
 * Treatment pills beside the rarity code. Rendered only when a treatment
 * applies, so standard printings keep the exact face they always had.
 */
export function VariantBadges({ treatment }: { treatment: CardVariant }) {
  return (
    <>
      {treatment.isFullArt ? (
        <span
          data-testid="variant-full-art"
          title="Full-art printing"
          className="rounded-md bg-amber-400 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-black shadow-sm"
        >
          FULL ART
        </span>
      ) : null}
      {treatment.isShiny ? (
        <span
          data-testid="variant-shiny"
          title="Shiny printing: 1 in 3,000"
          className="rounded-md bg-fuchsia-500 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white shadow-sm"
        >
          SHINY
        </span>
      ) : null}
    </>
  );
}

/**
 * Gold topographic contour overlay for Legendary+ printings.
 *
 * Anthracite face, gold topo lines, gold L+ badge - the spec look. Drawn as
 * an inline SVG (concentric wobbled contours, not a real elevation map)
 * tiled across the artwork zone at low opacity: decorative, so screen
 * readers skip it and contrast math never depends on it.
 */
const TOPO_PATTERN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120' viewBox='0 0 120 120'%3E%3Cg fill='none' stroke='%23d4af37' stroke-width='1' opacity='0.55'%3E%3Cpath d='M-10,30 C20,10 50,50 90,25 C110,15 125,25 135,20'/%3E%3Cpath d='M-10,45 C25,25 55,65 95,40 C115,30 125,40 135,35'/%3E%3Cpath d='M-10,60 C30,40 60,80 100,55 C120,45 125,55 135,50'/%3E%3Cpath d='M-10,75 C35,55 65,95 105,70 C125,60 125,70 135,65'/%3E%3Cpath d='M-10,90 C40,70 70,110 110,85 C130,75 125,85 135,80'/%3E%3Cpath d='M-10,105 C45,85 75,125 115,100 C135,90 125,100 135,95'/%3E%3C/g%3E%3C/svg%3E\")";

function LegendaryPlusTopo() {
  return (
    <div
      aria-hidden
      data-testid="legendary-plus-topo"
      className="pointer-events-none absolute inset-0 opacity-20"
      style={{ backgroundImage: TOPO_PATTERN }}
    />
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
