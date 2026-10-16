'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { Eye, EyeOff, Puzzle, Shield, Swords } from 'lucide-react';

import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import { RARITY_CODES, type RarityTier } from '@/lib/scoring';
import { hasHolographicBorder, STANDARD_VARIANT, type CardVariant } from '@/lib/cards/variants';
import { cardBackgroundUrl } from '@/lib/card-backgrounds';
import { CARD_ARTWORK_SIZES } from '@/lib/card-artwork';
import { HOLO_BORDER, rarityStyle } from '@/lib/rarity-styles';
import { useArtworkBlur, useBlockedWords } from '@/lib/settings';
import { matchesBlockedWords } from '@/lib/content-preferences';
import type { DisplayCard } from '@/lib/card-types';
import { cardSummary } from '@/lib/card-summary';
import { CardFavoriteButton } from './cards/card-favorite-button';

/**
 * Saturated pastel skins per tier: the frame carries a strong saturated
 * border and the code pill a deep tone of the same hue. The body tint shows
 * only while the tier's PNG background (see `lib/card-backgrounds.ts`)
 * loads - text always renders white-on-scrim. Common runs cool mint; heat
 * climbs the ladder to the Legendary gold edge.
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
 * True when the title wraps to two or more lines (drives the body clamp).
 *
 * A ~15-line `ResizeObserver` on the title: one-line titles leave room for
 * a three-line body, taller titles squeeze it to two so the footer never
 * gets pushed off the plate. Re-measures on title change, resize and font
 * load; SSR and old browsers (no `ResizeObserver`) read single-line, which
 * is the roomy — never clipped — default.
 */
function useTitleIsTall(title: string): {
  ref: React.RefObject<HTMLHeadingElement | null>;
  tall: boolean;
} {
  const ref = useRef<HTMLHeadingElement | null>(null);
  const [tall, setTall] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
      if (!Number.isFinite(lineHeight) || lineHeight <= 0) {
        setTall(false);
        return;
      }
      setTall(Math.round(el.clientHeight / lineHeight) >= 2);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    // Re-measure after observing: test doubles (and some engines) only
    // expose dimensions once observed.
    measure();
    return () => observer.disconnect();
  }, [title]);
  return { ref, tall };
}

/**
 * Artwork anchor for card faces, matching the original game: portraits and
 * subjects sit high in Wikipedia images, so `center 28%` keeps faces in
 * frame where `center` decapitates them.
 */
export const ARTWORK_POSITION = 'center 28%';

interface WikiCardProps {
  card: DisplayCard;
  /** Adds a hover-lift to the card. */
  interactive?: boolean;
  className?: string;
  /** Reveal animation, applied when a pack is opened. */
  revealDelayMs?: number;
  /**
   * Top-right corner action (e.g. the collection's favourite toggle).
   * Defaults to a static star reflecting `card.isFavorite`.
   */
  action?: React.ReactNode;
  onFavoriteChange?: (value: boolean) => void;
  /**
   * Open the card details modal. When present the whole card becomes a
   * keyboard-operable button (Enter/Space) with a pointer cursor; when
   * absent the card stays a static article - server-render friendly.
   */
  onSelect?: (card: DisplayCard) => void;
  /** Optional context for a sequence, e.g. the card's position in a pack. */
  selectLabel?: string;
  /**
   * Pull treatment. Defaults to the variant carried by the card itself
   * (fresh openings and owned copies) - standard printing otherwise.
   */
  variant?: CardVariant;
  /**
   * Face density. `md` (default) is the grid face: lead-or-summary body in
   * two lines. `lg` is the detail face: when the card carries lead text it
   * fills the available body with article text, clipping overflow;
   * without lead text it renders the `md`
   * body. Faces carry no single category line, so there is nothing to
   * swap out - the one-liner slot doubles as the fallback.
   */
  size?: 'md' | 'lg';
}

/**
 * A single playable card, styled like the physical collectible: a hard
 * 45/55 split between the photo band and the text plate over a full-bleed
 * zoomed rarity backplate, then a centered title, short extract and a
 * bottom-pinned red-ATK / blue-DEF footer.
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
  onFavoriteChange,
  onSelect,
  selectLabel,
  variant,
  size = 'md',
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
  const [blockedWords] = useBlockedWords();
  const [revealed, setRevealed] = useState(false);
  const sensitive =
    card.isSensitive === true ||
    matchesBlockedWords(
      blockedWords,
      card.displayTitle,
      card.snippet,
      card.extract,
      ...(card.categories ?? []),
    );
  const blurred = blurArtwork && sensitive && !revealed;
  // Body copy: the article lead when the backend has loaded it, the
  // one-line summary until then (older rows predate the column).
  const bodyText = cardSummary(card.snippet, card.extract);
  // Detail faces lead with the full excerpt; grid faces keep the compact
  // two-liner. The blur decision never depends on this text: it reads the
  // stored `isSensitive` flag (resolved server-side before first paint),
  // so late-arriving copy can neither blur nor unblur the artwork.
  const detailExcerpt = size === 'lg' && card.extract?.trim() ? card.extract : null;
  const { ref: titleRef, tall: titleTall } = useTitleIsTall(card.displayTitle);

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
              if ((event.target as HTMLElement).closest('button')) return;
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onSelect(card);
              }
            }
          : undefined
      }
      role={selectable ? 'button' : undefined}
      tabIndex={selectable ? 0 : undefined}
      aria-label={selectable ? (selectLabel ?? `View details for ${card.displayTitle}`) : undefined}
      title={selectable ? 'View details' : undefined}
      className={cn(
        'group relative flex aspect-[5/7] flex-col overflow-hidden rounded-2xl border-2 shadow-card [container-type:inline-size]',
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
      {/* Zoomed rarity backplate: full-bleed at 180% under everything on
          standard printings (full art keeps its photo ground). Scaling past
          the edges keeps the texture from reading as a flat wash. */}
      {fullArt ? null : (
        <div
          aria-hidden
          data-testid="card-backplate"
          className="absolute inset-0 scale-[1.8]"
          style={{
            backgroundImage: `url("${cardBackgroundUrl(card.rarity)}")`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
          }}
        />
      )}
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
      {/* Photo band: a hard 45% split, no gradient - a flat 20%-black bed
          seating the photo against the backplate. Full-art printings span
          the whole face instead. */}
      <div
        data-testid="card-artwork"
        className={cn(
          'overflow-hidden',
          fullArt ? 'absolute inset-0 z-20' : 'absolute inset-x-0 top-0 z-20 h-[45%] bg-black/20',
        )}
      >
        {card.imageUrl ? (
          <Image
            src={card.imageUrl}
            alt={card.displayTitle}
            fill
            sizes={CARD_ARTWORK_SIZES}
            style={{ objectPosition: ARTWORK_POSITION }}
            className={cn(
              'object-cover',
              shiny && '[filter:invert(1)_hue-rotate(180deg)]',
              blurred && 'scale-110 blur-md',
            )}
          />
        ) : (
          // Full-art printings without a photo fall back to the tier's own
          // background asset (not the grey placeholder), so the face keeps
          // its rarity identity; the scrim below preserves readability.
          <ArtworkFallback label={card.displayTitle} rarity={fullArt ? card.rarity : undefined} />
        )}

        {fullArt ? (
          <div
            aria-hidden
            data-testid="full-art-scrim"
            className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/25"
          />
        ) : null}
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
          {action !== undefined ? (
            action
          ) : card.userCardId ? (
            <CardFavoriteButton
              userCardId={card.userCardId}
              title={card.displayTitle}
              isFavorite={card.isFavorite}
              onChanged={onFavoriteChange}
            />
          ) : null}
        </div>
      </div>

      {/* Text plate: the lower 55%, absolutely positioned on standard
          printings (full art keeps its in-flow transparent overlay over the
          spacer). Slim, tight padding; the 55%-black overlay plus white
          shadowed glyphs holds WCAG AA on every asset. */}
      {fullArt ? <div aria-hidden className="h-[45%] w-full" /> : null}
      <div
        data-testid="card-body"
        className={cn(
          fullArt
            ? 'relative z-30 flex flex-1 flex-col bg-transparent'
            : 'absolute inset-x-0 bottom-0 top-[45%] z-20 flex flex-col',
        )}
      >
        {fullArt ? null : (
          <div aria-hidden data-testid="card-body-scrim" className="absolute inset-0 bg-black/55" />
        )}
        <div className="relative flex min-h-0 flex-1 flex-col px-2.5 pb-2.5 pt-1.5">
          <h3
            ref={titleRef}
            className="line-clamp-2 shrink-0 text-center text-sm font-bold leading-snug text-white [text-shadow:0_1px_8px_rgba(0,0,0,0.9)]"
          >
            {card.displayTitle}
          </h3>
          {detailExcerpt ? (
            <p className="mt-1 min-h-0 flex-1 overflow-hidden px-0.5 text-left text-xs leading-relaxed text-slate-200 [text-shadow:0_1px_6px_rgba(0,0,0,0.9)] sm:text-sm">
              {detailExcerpt}
            </p>
          ) : bodyText ? (
            <p
              className={cn(
                'mt-0.5 min-h-0 overflow-hidden px-0.5 text-center text-[11px] leading-snug text-slate-200 [text-shadow:0_1px_6px_rgba(0,0,0,0.9)]',
                titleTall ? 'line-clamp-2' : 'line-clamp-3',
              )}
            >
              {bodyText}
            </p>
          ) : null}

          {/* Raw Wikipedia categories stay in the data model (sets,
              search, quiz content) but off the physical card face. */}

          {/* Scale from this card's width, including miniature/fanned previews, not the viewport. */}
          <div
            data-testid="card-stats"
            className="mt-auto flex shrink-0 items-center justify-between gap-[0.75em] border-t border-white/25 pb-[0.2em] pt-[0.6em] font-mono font-bold tabular-nums [font-size:min(7cqw,20px)]"
          >
            <span
              className="inline-flex shrink-0 items-center gap-[0.25em] whitespace-nowrap text-red-300 [text-shadow:0_1px_6px_rgba(0,0,0,0.9)]"
              title={`Attack ${card.atk}`}
            >
              <Swords className="h-[1em] w-[1em] shrink-0" aria-hidden fill="currentColor" />
              <span>{formatNumber(card.atk).replace(/,/g, '\u202f')}</span>
            </span>
            <span
              className="inline-flex shrink-0 items-center gap-[0.25em] whitespace-nowrap text-blue-300 [text-shadow:0_1px_6px_rgba(0,0,0,0.9)]"
              title={
                card.indexedOnly
                  ? 'Defense is measured when card details are loaded'
                  : `Defense ${card.def}`
              }
            >
              <Shield className="h-[1em] w-[1em] shrink-0" aria-hidden fill="currentColor" />
              <span>{card.indexedOnly ? '—' : formatNumber(card.def).replace(/,/g, '\u202f')}</span>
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
          className="whitespace-nowrap rounded-md bg-amber-400 px-1.5 py-0.5 font-mono font-bold tabular-nums text-black shadow-sm [font-size:min(7cqw,11px)]"
        >
          FULL ART
        </span>
      ) : null}
      {treatment.isShiny ? (
        <span
          data-testid="variant-shiny"
          title="Shiny printing: 1 in 3,000"
          className="whitespace-nowrap rounded-md bg-fuchsia-500 px-1.5 py-0.5 font-mono font-bold tabular-nums text-white shadow-sm [font-size:min(7cqw,11px)]"
        >
          SHINY
        </span>
      ) : null}
    </>
  );
}

/**
 * Neutral puzzle-piece fallback shared by both card faces when Wikipedia
 * has no artwork for the article. Standard printings render a transparent
 * grey wash so the tier backplate shows through; full-art printings pass
 * their `rarity` so the face renders the tier's own background asset
 * instead - the dark overlay (plus the full-art scrim above it) keeps the
 * glyph and title readable.
 */
export function ArtworkFallback({ label, rarity }: { label: string; rarity?: RarityTier }) {
  if (rarity !== undefined) {
    return (
      <div
        aria-label={`No artwork available for ${label}`}
        role="img"
        data-testid="artwork-fallback-rarity"
        className="relative flex h-full items-center justify-center overflow-hidden"
        style={{
          backgroundImage: `url("${cardBackgroundUrl(rarity)}")`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }}
      >
        <div aria-hidden className="absolute inset-0 bg-black/45" />
        <Puzzle
          className="relative h-14 w-14 text-white/85 [filter:drop-shadow(0_1px_6px_rgba(0,0,0,0.8))]"
          strokeWidth={1.5}
          aria-hidden
        />
      </div>
    );
  }
  return (
    <div
      aria-label={`No artwork available for ${label}`}
      role="img"
      data-testid="artwork-fallback"
      className="flex h-full items-center justify-center bg-slate-500/20"
    >
      <Puzzle
        className="h-14 w-14 text-white/80 [filter:drop-shadow(0_1px_6px_rgba(0,0,0,0.8))]"
        strokeWidth={1.5}
        aria-hidden
      />
    </div>
  );
}
