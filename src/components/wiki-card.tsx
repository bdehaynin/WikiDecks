'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { Eye, EyeOff, Puzzle, Shield, Swords } from 'lucide-react';

import { cn } from '@/lib/cn';
import { RARITY_CODES, type RarityTier } from '@/lib/scoring';
import { hasStarFx, STANDARD_VARIANT, type CardVariant } from '@/lib/cards/variants';
import { cardBackgroundUrl, cardBorderBackgroundUrl } from '@/lib/card-backgrounds';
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
 * Artwork anchor for card faces, matching the original game: portraits and
 * subjects sit high in Wikipedia images, so `center 20%` keeps faces in
 * frame where `center` decapitates them. Lowered from 28% when the framed
 * artwork box got shorter - a short `cover` box crops harder, so the anchor
 * moved up to protect heads. The framed (non-full-art) photo re-anchors
 * per orientation on load - see `artworkAnchorFor`.
 */
export const ARTWORK_POSITION = 'center 20%';

/**
 * Orientation-aware artwork anchor: portrait photos carry faces high, so
 * they anchor near the top; landscape shots anchor lower; near-square
 * images keep a middle value. Pure and unit-tested - the framed image
 * starts at `ARTWORK_POSITION` and settles here once its dimensions load.
 */
export function artworkAnchorFor(naturalWidth: number, naturalHeight: number): string {
  if (naturalWidth <= 0 || naturalHeight <= 0) return ARTWORK_POSITION;
  if (isPortraitPhoto(naturalWidth, naturalHeight)) return 'center 12%';
  if (naturalWidth > naturalHeight * 1.1) return 'center 35%';
  return 'center 22%';
}

/** True when the photo is clearly taller than wide (10% margin). */
export function isPortraitPhoto(naturalWidth: number, naturalHeight: number): boolean {
  return naturalWidth > 0 && naturalHeight > naturalWidth * 1.1;
}

/** Maximum tilt in degrees per axis for the pointer-driven 3D effect. */
export const CARD_TILT_MAX_DEG = 12;

/**
 * Tracking margin in pixels around the face: once the pointer enters, the
 * tilt keeps following a little outside the borders before easing back, so
 * border hovers feel magnetic rather than glitchy.
 */
export const TILT_TRACK_MARGIN_PX = 28;

/**
 * Whether the pointer-driven 3D tilt may run: fine pointers only (touch
 * drags must keep scrolling), and never under `prefers-reduced-motion`.
 * An unknown environment (e.g. jsdom) counts as allowed; the call site
 * still guards on the explicit `tilt` opt-in.
 */
export function canTiltCards(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return (
    window.matchMedia('(pointer: fine)').matches &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Maximum counter-drift in pixels for the starfield parallax (kept small
 * so burst tips stay within ~2mm of the card's edges). */
export const STAR_PARALLAX_PX = 6;

/** How far the starfield floats above the card face, in pixels. */
export const STAR_FLOAT_PX = 46;

/**
 * How long the tilt reflections linger after the pointer stops (ms).
 * Reflections are motion-only: they fade shortly after movement ends,
 * even when the card rests tilted.
 */
export const SHEEN_FADE_MS = 180;

/**
 * Radiant accents for the Legendary FX: slow-twinkling four-pointed stars
 * scattered over the photo (two just past the card's edges, ≤2mm spill),
 * kept discreet so artwork and copy stay readable. Positions are
 * deterministic so screenshots stay stable.
 */
const RAY_TIP_GLINTS = [
  { left: '38%', top: '20%', size: 9, delay: '0s', duration: '4.2s', color: '#ffffff' },
  { left: '60%', top: '16%', size: 6, delay: '1.2s', duration: '3.6s', color: '#a5f3fc' },
  { left: '24%', top: '30%', size: 11, delay: '2.1s', duration: '4.6s', color: '#ffffff' },
  { left: '76%', top: '28%', size: 7, delay: '0.7s', duration: '3.9s', color: '#f0abfc' },
  { left: '8%', top: '40%', size: 8, delay: '2.8s', duration: '4.4s', color: '#fde68a' },
  { left: '92%', top: '42%', size: 9, delay: '1.6s', duration: '3.3s', color: '#ffffff' },
  { left: '-2%', top: '44%', size: 10, delay: '3.1s', duration: '4.8s', color: '#ffffff' },
  { left: '102%', top: '36%', size: 10, delay: '0.4s', duration: '3.5s', color: '#a5f3fc' },
  { left: '45%', top: '48%', size: 6, delay: '2.4s', duration: '5s', color: '#ffffff' },
  { left: '62%', top: '52%', size: 5, delay: '1.9s', duration: '4.1s', color: '#fde68a' },
] as const;

/**
 * Radiant burst for the rarest cards (Legendary only, via `hasStarFx`).
 * Pure decoration: pointer-transparent, hidden from assistive tech, and
 * frozen for reduced-motion players via `motion-safe` on the glints (the
 * rays themselves are static). The drop shadow lifts the burst off the
 * face; the optional `layerRef` lets the tilt handler rotate and lift the
 * whole burst with the card for a fake-3D feel.
 */
export function CardStars({ layerRef }: { layerRef?: React.Ref<HTMLDivElement> }) {
  return (
    <div
      ref={layerRef}
      aria-hidden
      data-testid="card-stars"
      className="pointer-events-none absolute inset-0 z-20 transition-transform duration-150"
    >
      {RAY_TIP_GLINTS.map((glint, index) => (
        <svg
          key={index}
          viewBox="0 0 24 24"
          style={{
            left: glint.left,
            top: glint.top,
            width: glint.size,
            height: glint.size,
            color: glint.color,
            animationDelay: glint.delay,
            animationDuration: glint.duration,
            filter:
              'drop-shadow(0 3px 2px rgba(0, 0, 0, 0.45)) drop-shadow(0 0 2px rgba(255, 255, 255, 0.9)) drop-shadow(0 0 7px rgba(255, 215, 106, 0.35))',
          }}
          className="absolute motion-safe:animate-sparkle-twinkle"
        >
          <path
            d="M12 1 L14.3 9.7 L23 12 L14.3 14.3 L12 23 L9.7 14.3 L1 12 L9.7 9.7 Z"
            fill="currentColor"
          />
        </svg>
      ))}
    </div>
  );
}

/**
 * Framed photo with orientation-aware anchoring: starts at the default
 * anchor, then re-anchors once the real dimensions load (portraits show
 * more of the top, landscapes sit lower) and reports portrait photos so
 * the frame can grow taller for them. State-local, so each card settles
 * independently without re-rendering its neighbours.
 */
function FramedArtworkImage({
  src,
  title,
  shiny,
  blurred,
  onSettled,
}: {
  src: string;
  title: string;
  shiny: boolean;
  blurred: boolean;
  onSettled?: (portrait: boolean) => void;
}) {
  const [anchor, setAnchor] = useState<string>(ARTWORK_POSITION);
  return (
    <Image
      src={src}
      alt={title}
      fill
      sizes="(max-width: 640px) 90vw, (max-width: 1024px) 45vw, 300px"
      style={{ objectPosition: anchor }}
      onLoad={(event) => {
        const img = event.currentTarget;
        setAnchor(artworkAnchorFor(img.naturalWidth, img.naturalHeight));
        onSettled?.(isPortraitPhoto(img.naturalWidth, img.naturalHeight));
      }}
      className={cn(
        'object-cover',
        shiny && '[filter:invert(1)_hue-rotate(180deg)]',
        blurred && 'scale-110 blur-md',
      )}
    />
  );
}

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
   * Face density. `md` (default) is the grid face with a compact two-line
   * body. `lg` is the detail face: lead text renders up to nine lines;
   * without lead text it renders the `md` body.
   */
  size?: 'md' | 'lg';
  /**
   * Pocket-style 3D tilt with lean-driven sheen. Opt-in: the
   * pack-opening stage and the single-card inspection modal pass it;
   * collection grids stay flat so browsing stays calm. Defaults off.
   */
  tilt?: boolean;
}

/**
 * A single playable card: a rarity-pattern border band (gold marble,
 * rippling, on Legendary) frames the face, which stacks a compact header
 * (rarity code, centred title, favourite control), a thick-framed artwork,
 * and a body (extract plus larger red-ATK / blue-DEF footer).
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
  tilt = false,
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
  // Star-sparkle FX and the iridescent border: Legendary base rarity only -
  // treatments at lower tiers never qualify (see `hasStarFx`). The border
  // band is what carries rarity the hardest.
  const stars = hasStarFx(card.rarity);
  // Moderation preference: blur flagged card photos until the player opts
  // out globally or peeks at this one ("Click to reveal" toggles per
  // card). The switch alone never blurs: `isSensitive` must also hold, so
  // ordinary artwork stays sharp when the toggle is on - and always when
  // it is off. The peek is a real button, so the selectable card's click
  // guard (`closest('button')`) keeps it from opening details.
  const [blurArtwork] = useArtworkBlur();
  const [blockedWords] = useBlockedWords();
  const [revealed, setRevealed] = useState(false);
  // Portrait photos earn a taller frame (see below): a fixed wide frame
  // crops ~40% off tall images, which no anchor alone can fix.
  const [tallArt, setTallArt] = useState(false);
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

  const frameRef = useRef<HTMLElement | null>(null);
  const glareRef = useRef<HTMLDivElement | null>(null);
  const starsRef = useRef<HTMLDivElement | null>(null);
  const sheenTimer = useRef<number | null>(null);
  // Cached pre-tilt box + hover flag. The box is captured on entry and
  // reused for the whole hover: reading the live box mid-tilt feeds the
  // transform back into itself and the card jitters (worst at the borders,
  // where a shifted box flips the pointer fraction).
  const hoverBox = useRef<DOMRect | null>(null);
  const hovering = useRef(false);
  // Pocket-style 3D tilt is opt-in (`tilt`): the pack-opening stage and the
  // single-card inspection modal. The pack-reveal face owns `transform`
  // through its keyframed animation, so it still opts out here.
  const tiltActive = tilt === true && revealDelayMs === undefined;

  const resetTiltVisual = useCallback(() => {
    // Clearing the inline transform hands control back to the CSS hover
    // lift; the `transition-transform` class smooths the return.
    if (sheenTimer.current !== null) {
      window.clearTimeout(sheenTimer.current);
      sheenTimer.current = null;
    }
    const frame = frameRef.current;
    if (frame) frame.style.transform = '';
    if (glareRef.current) glareRef.current.style.opacity = '0';
    if (starsRef.current) starsRef.current.style.transform = '';
  }, []);

  const endHover = useCallback(() => {
    hovering.current = false;
    hoverBox.current = null;
    resetTiltVisual();
  }, [resetTiltVisual]);

  const applyTilt = useCallback(
    (clientX: number, clientY: number, pointerType: string | undefined) => {
      if (!tiltActive || !canTiltCards()) return;
      if (pointerType !== 'mouse' && pointerType !== 'pen') return;
      const frame = frameRef.current;
      const box = hoverBox.current;
      if (!frame || !box || box.width === 0 || box.height === 0) return;
      // Past the tracking margin the hover is over: ease back flat.
      if (
        clientX < box.left - TILT_TRACK_MARGIN_PX ||
        clientX > box.right + TILT_TRACK_MARGIN_PX ||
        clientY < box.top - TILT_TRACK_MARGIN_PX ||
        clientY > box.bottom + TILT_TRACK_MARGIN_PX
      ) {
        endHover();
        return;
      }
      // Clamped with overshoot: positions just outside the face keep
      // tilting instead of snapping to the edge angle.
      const overshoot = (value: number): number => Math.min(1.2, Math.max(-0.2, value));
      const px = overshoot((clientX - box.left) / box.width);
      const py = overshoot((clientY - box.top) / box.height);
      const rotateY = (px - 0.5) * 2 * CARD_TILT_MAX_DEG;
      const rotateX = (0.5 - py) * 2 * CARD_TILT_MAX_DEG;
      // Direct DOM writes (no state): pointermove fires every frame and the
      // tilt must track it without re-rendering the card. Depth comes from
      // the parent stage's perspective - the frame only rotates.
      frame.style.transform = `rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg)`;
      // Diagonal sheen driven by the lean angle, not the cursor: the
      // further the card tips, the brighter the reflection. Motion-only:
      // it fades shortly after the pointer stops, even tilted.
      const lean =
        Math.round(((Math.abs(rotateX) + Math.abs(rotateY)) / (2 * CARD_TILT_MAX_DEG)) * 100) / 100;
      const opacity = String(lean);
      if (glareRef.current) glareRef.current.style.opacity = opacity;
      if (sheenTimer.current !== null) window.clearTimeout(sheenTimer.current);
      sheenTimer.current = window.setTimeout(() => {
        if (glareRef.current) glareRef.current.style.opacity = '0';
      }, SHEEN_FADE_MS);
      // The starfield rides the same rotation but floats above the face,
      // so tipping the card reveals the gap between the layers. A slight
      // counter-drift sells the float.
      const starLayer = starsRef.current;
      if (starLayer) {
        starLayer.style.transform = `rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg) translateZ(${STAR_FLOAT_PX}px) translate(${((0.5 - px) * STAR_PARALLAX_PX).toFixed(1)}px, ${((0.5 - py) * STAR_PARALLAX_PX).toFixed(1)}px)`;
      }
    },
    [tiltActive, endHover],
  );

  // Window-level tracking: once the pointer enters, moves are followed even
  // a little outside the face (magnetic borders); scrolling or leaving the
  // document ends the hover since the cached box goes stale.
  useEffect(() => {
    if (!tiltActive || typeof window === 'undefined') return;
    const onMove = (event: PointerEvent): void => {
      if (!hovering.current) return;
      applyTilt(event.clientX, event.clientY, event.pointerType);
    };
    const onReset = (): void => {
      if (!hovering.current) return;
      endHover();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('scroll', onReset, true);
    document.addEventListener('mouseleave', onReset);
    return () => {
      if (sheenTimer.current !== null) {
        window.clearTimeout(sheenTimer.current);
        sheenTimer.current = null;
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('scroll', onReset, true);
      document.removeEventListener('mouseleave', onReset);
    };
  }, [tiltActive, applyTilt, endHover]);

  const captureHoverBox = (): void => {
    const frame = frameRef.current;
    if (frame) hoverBox.current = frame.getBoundingClientRect();
  };

  const handlePointerEnter = (): void => {
    if (!tiltActive) return;
    if (!hovering.current) captureHoverBox();
    hovering.current = true;
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLElement>): void => {
    if (!tiltActive) return;
    if (!hovering.current) {
      captureHoverBox();
      hovering.current = true;
    }
    applyTilt(event.clientX, event.clientY, event.pointerType);
  };

  const handlePointerLeave = (event: React.PointerEvent<HTMLElement>): void => {
    // The window tracker owns the margin: a leave just outside the face
    // keeps tilting until the pointer clears it; a far leave ends now.
    if (!hovering.current) return;
    const box = hoverBox.current;
    const farOutside =
      !box ||
      event.clientX < box.left - TILT_TRACK_MARGIN_PX ||
      event.clientX > box.right + TILT_TRACK_MARGIN_PX ||
      event.clientY < box.top - TILT_TRACK_MARGIN_PX ||
      event.clientY > box.bottom + TILT_TRACK_MARGIN_PX;
    if (farOutside) endHover();
  };

  return (
    // Perspective stage: the card and the starfield are sibling layers in
    // one 3D space, so the stars genuinely float above the face and spill
    // past its edges when the card tips.
    <div className="relative aspect-[5/7] [perspective:900px]">
      <article
        ref={frameRef}
        onPointerEnter={handlePointerEnter}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        style={{
          // Border band background for non-Legendary tiers (their face
          // motif); Legendary paints a dedicated metallic frame behind the
          // face instead (see below). Staggered pack reveals add their
          // animation delay alongside.
          ...(!stars
            ? {
                backgroundImage: `url("${cardBorderBackgroundUrl(card.rarity)}")`,
                backgroundSize: 'cover',
              }
            : undefined),
          // Stagger pack reveals by passing an increasing delay per card.
          ...(revealDelayMs !== undefined ? { animationDelay: `${revealDelayMs}ms` } : undefined),
        }}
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
        aria-label={
          selectable ? (selectLabel ?? `View details for ${card.displayTitle}`) : undefined
        }
        title={selectable ? 'View details' : undefined}
        className={cn(
          'group relative flex h-full w-full overflow-hidden rounded-2xl p-2.5 shadow-card',
          // Non-Legendary borders drift their tier motif (the only moving
          // dressing besides Legendary's pan - face foils stay static).
          !stars && 'motion-safe:animate-border-drift',
          shiny && 'ring-2 ring-fuchsia-300/70',
          interactive && 'transition-transform hover:-translate-y-1',
          selectable &&
            'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400',
          revealDelayMs !== undefined && 'animate-reveal-card',
          className,
        )}
      >
        {/* Legendary frame: baked gold marble drifting slowly behind
            the face. The gold recast lives in the asset itself. */}
        {stars ? (
          <div
            aria-hidden
            data-testid="legendary-border"
            style={{
              backgroundImage: `url("${cardBorderBackgroundUrl(card.rarity)}")`,
              backgroundSize: 'cover',
            }}
            className="absolute inset-0 rounded-2xl motion-safe:animate-border-drift"
          />
        ) : null}
        {/* Legendary undulation: an oversized marble twin panning over the
            frame, blended so big soft features crawl visibly around it. */}
        {stars ? (
          <span
            aria-hidden
            data-testid="legendary-marble-pan"
            style={{
              backgroundImage: `url("${cardBorderBackgroundUrl(card.rarity)}")`,
              backgroundSize: 'cover',
            }}
            className="absolute -inset-[35%] opacity-60 mix-blend-overlay motion-safe:animate-marble-pan"
          />
        ) : null}
        {/* Face: slate base, rarity pattern, scrim, then content. No
          photo-derived wash: the artwork area carries the image alone. */}
        <div className="relative z-10 flex h-full w-full flex-col overflow-hidden rounded-lg bg-slate-800">
          {fullArt && card.imageUrl ? (
            <Image
              src={card.imageUrl}
              alt={card.displayTitle}
              fill
              sizes="(max-width: 640px) 90vw, (max-width: 1024px) 45vw, 300px"
              style={{ objectPosition: ARTWORK_POSITION }}
              className={cn(
                'absolute inset-0 h-full w-full object-cover',
                shiny && '[filter:invert(1)_hue-rotate(180deg)]',
                blurred && 'scale-110 blur-md',
              )}
            />
          ) : null}
          {fullArt && !card.imageUrl ? (
            <div className="absolute inset-0">
              <ArtworkFallback label={card.displayTitle} rarity={card.rarity} />
            </div>
          ) : null}
          {/* Rarity motifs, kept: the tier asset veils the face under the
            tint so each tier keeps its identity. */}
          {!fullArt ? (
            <div
              aria-hidden
              data-testid="card-pattern"
              className="absolute inset-0 opacity-40"
              style={{
                backgroundImage: `url("${cardBackgroundUrl(card.rarity)}")`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
              }}
            />
          ) : null}
          {fullArt ? (
            <div
              aria-hidden
              data-testid="full-art-scrim"
              className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/25"
            />
          ) : (
            <div
              aria-hidden
              data-testid="card-body-scrim"
              className="absolute inset-0 bg-black/30"
            />
          )}
          {/* Shiny foil sweep: kept - it is the whole identity of the
          1-in-3,000 treatment, not ambient dressing. */}
          {shiny ? (
            <div
              aria-hidden
              data-testid="shiny-foil"
              className="card-holo-foil-overlay pointer-events-none absolute inset-0 z-10 bg-[linear-gradient(115deg,transparent_30%,rgba(255,255,255,0.35)_45%,rgba(190,160,255,0.45)_50%,rgba(255,255,255,0.35)_55%,transparent_70%)] bg-[length:250%_100%] motion-safe:animate-foil"
            />
          ) : null}
          {/* Tilt sheen: a fixed glass reflection whose brightness follows
            the lean angle (written by the handler) - never the cursor. Fades
            when motion stops. */}
          {tiltActive ? (
            <div
              ref={glareRef}
              aria-hidden
              data-testid="card-glare"
              className="pointer-events-none absolute inset-0 z-20 rounded-lg bg-[linear-gradient(115deg,transparent_30%,rgba(255,255,255,0.05)_40%,rgba(255,255,255,0.18)_47%,rgba(255,255,255,0.05)_54%,transparent_62%,transparent_72%,rgba(255,255,255,0.12)_80%,transparent_88%)] opacity-0 transition-opacity duration-200"
            />
          ) : null}
          {/* Header: rarity code left, title centred, favourite right.
            Ultra-compact - vertical room belongs to the artwork and the
            text panel, so the band is roughly half its old height.
            Legendary dresses it like the text panel below (face motif +
            gold veil), so name and text share one backdrop. */}
          <div
            data-testid="card-header"
            style={
              stars
                ? {
                    backgroundImage: `url("${cardBackgroundUrl(card.rarity)}")`,
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                  }
                : undefined
            }
            className={cn('relative overflow-hidden px-2 pt-0.5', stars && 'mx-2 mt-1 rounded-md')}
          >
            {stars ? (
              <div
                aria-hidden
                data-testid="card-header-veil"
                className="absolute inset-0 bg-amber-950/70"
              />
            ) : null}
            <div className="relative flex items-center gap-1">
              <span className="flex items-center gap-1">
                <span
                  className={cn(
                    'rounded px-1 py-px font-mono text-[10px] font-bold tabular-nums shadow-sm',
                    skin.pill,
                  )}
                  title={card.rarityLabel}
                >
                  {RARITY_CODES[card.rarity]}
                </span>
                <VariantBadges treatment={treatment} />
              </span>
              <h3 className="min-w-0 flex-1 translate-y-[1px] truncate text-center text-xs font-extrabold leading-tight text-white [text-shadow:0_1px_8px_rgba(0,0,0,0.9)]">
                {card.displayTitle}
              </h3>
              {action !== undefined ? (
                action
              ) : card.userCardId ? (
                <span className="translate-y-[2px] rounded bg-white/70 p-0.5 shadow-sm backdrop-blur-sm">
                  <CardFavoriteButton
                    compact
                    userCardId={card.userCardId}
                    title={card.displayTitle}
                    isFavorite={card.isFavorite}
                    onChanged={onFavoriteChange}
                  />
                </span>
              ) : null}
            </div>
          </div>
          {/* Thick-framed artwork: a padded inner frame mounts the photo,
          cropped to fill (`cover`, anchored high so faces survive). */}
          {!fullArt ? (
            <div
              className={cn(
                'relative mx-2 mt-1 rounded-lg bg-black/35 p-2 ring-1 ring-white/15 transition-[height] duration-300 ease-out',
                tallArt ? 'h-[52%]' : 'h-[42%]',
              )}
            >
              <div
                data-testid="card-artwork"
                className="relative h-full w-full overflow-hidden rounded-md bg-black/40 ring-1 ring-black/50"
              >
                {card.imageUrl ? (
                  <FramedArtworkImage
                    src={card.imageUrl}
                    title={card.displayTitle}
                    shiny={shiny}
                    blurred={blurred}
                    onSettled={setTallArt}
                  />
                ) : (
                  <ArtworkFallback label={card.displayTitle} />
                )}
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
              </div>
            </div>
          ) : null}

          {/* Body: the extract and stats sit on their own rounded panel
            filling most of the area under the artwork. Legendary dresses
            it in the face motif tinted violet like the border, under a
            readability veil; other tiers keep the neutral panel. */}
          <div data-testid="card-body" className="relative mx-2 mb-2 flex flex-1 flex-col">
            <div
              data-testid="card-text-panel"
              style={
                stars
                  ? {
                      backgroundImage: `url("${cardBackgroundUrl(card.rarity)}")`,
                      backgroundSize: 'cover',
                      backgroundPosition: 'center',
                    }
                  : undefined
              }
              className={cn(
                'relative flex flex-1 flex-col overflow-hidden rounded-lg px-2 pb-2 pt-1',
                !stars && 'bg-black/50',
              )}
            >
              {stars ? (
                <div
                  aria-hidden
                  data-testid="card-text-veil"
                  className="absolute inset-0 bg-amber-950/70"
                />
              ) : null}
              <div className="relative flex min-h-0 flex-1 flex-col">
                {detailExcerpt ? (
                  <p className="mt-1 line-clamp-[9] overflow-hidden px-0.5 text-left text-xs leading-relaxed text-slate-200 [text-shadow:0_1px_6px_rgba(0,0,0,0.9)] sm:text-sm">
                    {detailExcerpt}
                  </p>
                ) : bodyText ? (
                  <p className="line-clamp-2 min-h-[2rem] px-0.5 text-center text-[11px] leading-snug text-slate-200 [text-shadow:0_1px_6px_rgba(0,0,0,0.9)]">
                    {bodyText}
                  </p>
                ) : null}

                {/* Raw Wikipedia categories stay in the data model (sets,
            search, quiz content) but off the physical card face. */}

                <div className="mt-auto flex items-center justify-between px-1 pb-0.5 text-sm font-extrabold tabular-nums">
                  <span
                    className="inline-flex items-center gap-1.5 text-red-300 [text-shadow:0_1px_6px_rgba(0,0,0,0.9)]"
                    title={`Attack ${card.atk}`}
                  >
                    <Swords className="h-5 w-5" aria-hidden fill="currentColor" />
                    {card.atk}
                  </span>
                  <span
                    className="inline-flex items-center gap-1.5 text-blue-300 [text-shadow:0_1px_6px_rgba(0,0,0,0.9)]"
                    title={
                      card.indexedOnly
                        ? 'Defense is measured when card details are loaded'
                        : `Defense ${card.def}`
                    }
                  >
                    <Shield className="h-5 w-5" aria-hidden fill="currentColor" />
                    {card.indexedOnly ? '—' : card.def}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </article>
      {/* Legendary star FX: arc starfield floating above the card on its
          own layer - end stars spill past the card's edges when it tips. */}
      {stars ? <CardStars layerRef={starsRef} /> : null}
    </div>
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
