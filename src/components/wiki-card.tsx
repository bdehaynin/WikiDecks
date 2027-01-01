'use client';

import { useEffect, useRef, useState } from 'react';
import { pauseOffscreen } from '@/lib/pause-offscreen';
import Image from 'next/image';
import { Eye, EyeOff, Puzzle, Shield, Swords } from 'lucide-react';

import { cn } from '@/lib/cn';
import { RARITY_CODES, type RarityTier } from '@/lib/scoring';
import { hasHolographicBorder, normalizeCardVariant, type CardVariant } from '@/lib/cards/variants';
import { cardBackgroundUrl } from '@/lib/card-backgrounds';
import { CARD_ARTWORK_SIZES } from '@/lib/card-artwork';
import { cardFacePicture, tooSmallFor } from '@/lib/card-face-picture';
import { HOLO_BORDER, rarityStyle } from '@/lib/rarity-styles';
import { useArtworkBlur, useBlockedWords } from '@/lib/settings';
import { matchesBlockedWords } from '@/lib/content-preferences';
import type { DisplayCard } from '@/lib/card-types';
import { cardSummary, withoutEmptyBrackets } from '@/lib/card-summary';
import { artworkMonogram } from '@/lib/card-monogram';
import { blockTouchMenu } from '@/lib/touch-menu';
import { tagColorStyle } from '@/lib/tag-colors';
import { stripTagHashes } from '@/lib/tags';
import { articleLeads } from '@/lib/api-client';
import { CardFavoriteButton } from './cards/card-favorite-button';

/**
 * Saturated pastel skins per tier: the frame carries a strong saturated
 * border and the code pill a deep tone of the same hue. The body tint shows
 * only while the tier's background (see `lib/card-backgrounds.ts`)
 * loads - text renders in dark ink straight on the artwork. Common runs cool mint; heat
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

/**
 * Type scale per card size selection. Body copy is deliberately larger than the
 * original game's so a card can be read without opening it; the large setting
 * is the "read me" size, small keeps cards dense.
 */
const CARD_TYPE: Record<
  'small' | 'medium' | 'large',
  {
    title: string;
    summary: string;
    excerpt: string;
    summaryLines: [number, number];
    summaryTight?: [string, string];
  }
> = {
  small: {
    title: 'text-[clamp(6px,9.5cqw,12px)] sm:text-xs',
    summary: 'text-[clamp(5px,7.5cqw,10px)] leading-snug sm:text-[10px]',
    excerpt: 'text-[10px] leading-[1.4]',
    summaryLines: [2, 2],
  },
  medium: {
    title: 'text-[clamp(6px,9.5cqw,14px)] sm:text-sm',
    summary: 'text-[clamp(5px,7.5cqw,12px)] leading-snug sm:text-xs',
    excerpt: 'text-xs leading-[1.4] sm:text-[13px]',
    summaryLines: [3, 2],
    // The narrowest desktop cards (Auctions) have room for one line less.
    summaryTight: [
      'sm:[@container(max-width:160px)]:line-clamp-2',
      'sm:[@container(max-width:160px)]:line-clamp-1',
    ],
  },
  large: {
    title: 'text-[clamp(6px,8cqw,16px)] sm:text-base',
    summary: 'text-[clamp(5px,6cqw,14px)] leading-snug sm:text-sm',
    excerpt: 'text-[clamp(5px,6cqw,13px)] leading-[1.45] sm:text-[15px]',
    summaryLines: [4, 3],
  },
};

// Literal class names so Tailwind keeps them.
const SUMMARY_CLAMP: Record<number, string> = {
  2: 'line-clamp-2',
  3: 'line-clamp-3',
  4: 'line-clamp-4',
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
  lines: number;
} {
  const ref = useRef<HTMLHeadingElement | null>(null);
  const [lines, setLines] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
      if (!Number.isFinite(lineHeight) || lineHeight <= 0) {
        setLines(1);
        return;
      }
      setLines(Math.max(1, Math.round(el.clientHeight / lineHeight)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    // Re-measure after observing: test doubles (and some engines) only
    // expose dimensions once observed.
    measure();
    return () => observer.disconnect();
  }, [title]);
  return { ref, tall: lines >= 2, lines };
}

/**
 * Clamp the article lead to complete lines within the space left above the
 * card footer. The fixed one-line initial clamp prevents a clipped first
 * paint while dimensions are measured; ResizeObserver keeps the line count
 * correct as responsive grid cards change width or height.
 */
function useFittingExcerptLines(
  text: string,
  density: 'small' | 'medium' | 'large',
  contentRef: React.RefObject<HTMLDivElement | null>,
  titleRef: React.RefObject<HTMLHeadingElement | null>,
  footerRef: React.RefObject<HTMLDivElement | null>,
  tagsRef: React.RefObject<HTMLDivElement | null>,
): {
  ref: React.RefObject<HTMLParagraphElement | null>;
  lines: number;
} {
  const ref = useRef<HTMLParagraphElement | null>(null);
  const [lines, setLines] = useState(1);

  useEffect(() => {
    const element = ref.current;
    const content = contentRef.current;
    const title = titleRef.current;
    const footer = footerRef.current;
    const tags = tagsRef.current;
    if (!element || !content || !title || !footer) return;
    let active = true;

    const measure = () => {
      if (!active) return;
      const style = getComputedStyle(element);
      const lineHeight = parseFloat(style.lineHeight);
      // Layout offsets, not getBoundingClientRect: the detail card sits inside a
      // tilt/scale transform, and transformed rects would misjudge the space.
      const limit = tags ?? footer;
      const limitGap = tags ? parseFloat(getComputedStyle(tags).marginTop) || 0 : 0;
      const availableHeight = limit.offsetTop - limitGap - element.offsetTop;
      if (!Number.isFinite(lineHeight) || lineHeight <= 0 || availableHeight <= 0) {
        setLines(1);
        return;
      }
      // Leave a pixel of slack for sub-pixel rounding so the final line can
      // never be clipped vertically by the stats footer.
      setLines(Math.max(1, Math.floor((availableHeight - 2) / lineHeight)));
    };

    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(content);
    observer?.observe(title);
    observer?.observe(footer);
    if (tags) observer?.observe(tags);
    window.addEventListener('resize', measure);
    void document.fonts?.ready.then(measure);
    return () => {
      active = false;
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [contentRef, density, footerRef, tagsRef, text, titleRef]);

  return { ref, lines };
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
   * Face density. `md` (default) keeps grid cards concise. `lg` uses the
   * available body space for article text when a lead is loaded, clipping
   * only when it reaches the card footer. Without a lead it falls back to
   * the concise summary.
   */
  size?: 'md' | 'lg';
  /** Grid density controls article readability independently of the card behavior. */
  gridDensity?: 'small' | 'medium' | 'large';
  /** Preload a small number of above-the-fold marketing card images. */
  priority?: boolean;
  /** User-assigned collection tags shown on the card face. */
  tags?: string[];
  tagColors?: Record<string, string>;
  /**
   * Skip this card's own lazy article-text fetch. Set by callers (the card
   * details modal) that already resolve and supply `card.extract`
   * themselves - without this, both fetches race the same lead text into
   * state and whichever resolves last decides what's on screen.
   */
  skipArticleFetch?: boolean;
  /**
   * `sizes` for the artwork image. Defaults to the grid sizes; a card shown
   * larger than a grid tile (the pack reveal) passes its own so the browser
   * fetches artwork sharp enough for it.
   */
  artworkSizes?: string;
  /**
   * Never clip the title. For a card shown smaller than a grid tile (the card
   * of the day), where two lines at grid type cut most article titles: the
   * title wraps freely, long titles step down a size, and the summary gives
   * way once the title wraps (it would only show a clipped line or two).
   */
  fitTitle?: boolean;
}

/**
 * Titles longer than this take a smaller face under `fitTitle`, so even a
 * four-line title leaves room for the ATK/DEF footer. A length rule rather
 * than a measured one: shrinking on measured lines would flip back and forth.
 */
export const FIT_TITLE_LONG_CHARS = 32;

/** What a card shows as a coloured letter and two bare numbers, in words for screen readers. */
export function cardFacts(card: DisplayCard): string {
  const defense = card.indexedOnly ? '' : `, defense ${card.def}`;
  return `${card.rarityLabel}, attack ${card.atk}${defense}`;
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
  gridDensity = 'medium',
  priority = false,
  tags = [],
  tagColors = {},
  skipArticleFetch = false,
  artworkSizes,
  fitTitle = false,
}: WikiCardProps) {
  const skin = CARD_SKIN[card.rarity];
  const treatment = normalizeCardVariant(variant ?? card.variant);
  const selectable = typeof onSelect === 'function';

  const shiny = treatment.isShiny;
  // Keep existing rarity border decoration and shiny treatment.
  // The future illustrated-card holo printing has not been introduced.
  const holo = hasHolographicBorder(card.rarity, treatment);
  // Moderation preference: blur flagged card photos until the player opts
  // out globally or peeks at this one ("Reveal" toggles per
  // card). The switch alone never blurs: `isSensitive` must also hold, so
  // ordinary artwork stays sharp when the toggle is on - and always when
  // it is off. The peek is a real button, so the selectable card's click
  // guard (`closest('button')`) keeps it from opening details.
  const [blurArtwork] = useArtworkBlur();
  const [blockedWords] = useBlockedWords();
  const [revealed, setRevealed] = useState(false);
  // A Wikimedia file can be renamed or deleted after the card was drawn; show
  // the neutral placeholder instead of the browser's broken-image alt text.
  const [failedArtwork, setFailedArtwork] = useState<string | null>(null);
  const artworkFailed = Boolean(card.imageUrl) && failedArtwork === card.imageUrl;
  // Grid cards ask for a lighter picture when theirs is oversized, and go back to the full one if
  // it would look soft here or does not load.
  const [fullArtwork, setFullArtwork] = useState<string | null>(null);
  const artwork =
    card.imageUrl && size !== 'lg' && fullArtwork !== card.imageUrl
      ? cardFacePicture(card.imageUrl)
      : card.imageUrl;
  const lighterArtwork = artwork !== card.imageUrl;
  const [shouldLoadArticleText, setShouldLoadArticleText] = useState(false);
  const [loadedArticleText, setLoadedArticleText] = useState('');
  const articleRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!holo && !shiny) return;
    return pauseOffscreen(articleRef.current);
  }, [holo, shiny]);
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
  // Listed before it is on screen, so that the text comes with that of the cards above.
  const listsText = !skipArticleFetch && size === 'lg' && !card.extract?.trim();
  useEffect(
    () => (listsText ? articleLeads.list(card.wikiTitle) : undefined),
    [listsText, card.wikiTitle],
  );
  useEffect(() => {
    if (skipArticleFetch || size !== 'lg' || card.extract?.trim() || loadedArticleText.trim())
      return;

    const element = articleRef.current;
    if (!element || typeof IntersectionObserver === 'undefined') {
      setShouldLoadArticleText(true);
      return;
    }

    // IntersectionObserver can miss an element that was already visible when
    // the card size changed (for example, after selecting Large). Start the
    // request directly for cards already in or near the viewport, and keep
    // observing off-screen cards so the catalog does not fetch every page at
    // once.
    const bounds = element.getBoundingClientRect();
    if (bounds.top <= window.innerHeight + 160 && bounds.bottom >= -160) {
      setShouldLoadArticleText(true);
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setShouldLoadArticleText(true);
        observer.disconnect();
      },
      { rootMargin: '160px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [card.extract, loadedArticleText, size, skipArticleFetch]);

  useEffect(() => {
    if (skipArticleFetch || !shouldLoadArticleText || card.extract?.trim() || loadedArticleText)
      return;
    let cancelled = false;
    void articleLeads
      .read(card.wikiTitle)
      .then((extract) => {
        if (!cancelled) setLoadedArticleText(extract);
      })
      .catch(() => {
        // Keep the existing summary visible if Wikimedia text cannot load.
      });
    return () => {
      cancelled = true;
    };
  }, [card.extract, card.wikiTitle, loadedArticleText, shouldLoadArticleText, skipArticleFetch]);

  // Body copy: the article lead when the backend has loaded it, the
  // one-line summary until then (older rows predate the column).
  const bodyText = cardSummary(card.snippet, card.extract);
  const articleText = card.extract?.trim() ? card.extract : loadedArticleText;
  // Expanded faces lead with the article excerpt; compact faces keep the
  // one-line summary. The blur decision never depends on this text: it reads the
  // stored `isSensitive` flag (resolved server-side before first paint),
  // so late-arriving copy can neither blur nor unblur the artwork.
  const detailExcerpt =
    size === 'lg' && articleText.trim() ? withoutEmptyBrackets(articleText).trim() : null;
  const { ref: titleRef, tall: titleTall, lines: titleLines } = useTitleIsTall(card.displayTitle);
  const [summaryLinesFree, summaryLinesTall] = CARD_TYPE[gridDensity].summaryLines;
  const summaryClamp = SUMMARY_CLAMP[titleTall ? summaryLinesTall : summaryLinesFree];
  const bodyContentRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const tagsRef = useRef<HTMLDivElement | null>(null);
  const { ref: excerptRef, lines: excerptLines } = useFittingExcerptLines(
    detailExcerpt ?? '',
    gridDensity,
    bodyContentRef,
    titleRef,
    footerRef,
    tagsRef,
  );

  return (
    <article
      ref={articleRef}
      style={{
        containerType: 'inline-size',
        // Stagger pack reveals by passing an increasing delay per card.
        ...(revealDelayMs !== undefined ? { animationDelay: `${revealDelayMs}ms` } : {}),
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
      aria-label={selectable ? (selectLabel ?? `View details for ${card.displayTitle}`) : undefined}
      aria-description={selectable ? cardFacts(card) : undefined}
      title={selectable ? 'View details' : undefined}
      data-wiki-card=""
      onContextMenu={blockTouchMenu}
      className={cn(
        'no-touch-menu group relative flex aspect-[5/7] flex-col overflow-hidden rounded-2xl border-2 shadow-card',
        skin.body,
        skin.frame,
        shiny && 'ring-2 ring-fuchsia-300/70',
        holo && HOLO_BORDER[card.rarity],
        interactive && 'transition-transform hover:-translate-y-1',
        // The text can be selected, but the mouse never turns into a text cursor over a card.
        // Inside a link or button, the card keeps that control's own cursor.
        selectable
          ? 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400'
          : 'cursor-default [:is(a,button)_&]:cursor-[inherit]',
        revealDelayMs !== undefined && 'animate-reveal-card',
        className,
      )}
    >
      {/* Rarity backplate shared by every printing. */}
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
      {/* Holographic shimmer sweep in the tier's glow colour (CSS var,
          so one overlay serves every tier); the ring/shadow accent on the
          frame comes from the per-tier map above. */}
      {holo ? (
        <div
          aria-hidden
          data-testid="holo-border"
          style={rarityStyle(card.rarity)}
          className="pointer-events-none absolute inset-0 z-10 rounded-2xl bg-[linear-gradient(115deg,transparent_30%,var(--rarity-glow)_50%,transparent_70%)] bg-[length:200%_100%] motion-safe:animate-foil"
        />
      ) : null}
      {/* Artwork occupies the upper 45% on all cards. */}
      <div
        data-testid="card-artwork"
        className="absolute inset-x-0 top-0 z-20 h-[45%] overflow-hidden bg-black/20"
      >
        {card.imageUrl && !artworkFailed ? (
          <Image
            src={artwork ?? card.imageUrl}
            alt={card.displayTitle}
            onError={() =>
              lighterArtwork
                ? setFullArtwork(card.imageUrl ?? null)
                : setFailedArtwork(card.imageUrl ?? null)
            }
            onLoad={
              lighterArtwork
                ? ({ currentTarget: picture }) => {
                    const box = { width: picture.clientWidth, height: picture.clientHeight };
                    if (tooSmallFor(picture, box, window.devicePixelRatio))
                      setFullArtwork(card.imageUrl ?? null);
                  }
                : undefined
            }
            fill
            priority={priority}
            sizes={artworkSizes ?? CARD_ARTWORK_SIZES}
            style={{ objectPosition: ARTWORK_POSITION }}
            className={cn(
              'object-cover',
              shiny && 'hue-rotate-180 invert',
              blurred && 'scale-110 blur-md',
            )}
          />
        ) : (
          <ArtworkFallback label={card.displayTitle} />
        )}

        {shiny ? (
          <div
            aria-hidden
            data-testid="shiny-foil"
            className="card-holo-foil-overlay pointer-events-none absolute inset-0 bg-[linear-gradient(115deg,transparent_30%,rgba(255,255,255,0.35)_45%,rgba(190,160,255,0.45)_50%,rgba(255,255,255,0.35)_55%,transparent_70%)] bg-[length:200%_100%] motion-safe:animate-foil"
          />
        ) : null}
        {blurArtwork && sensitive && card.imageUrl && !artworkFailed ? (
          <button
            type="button"
            onClick={() => setRevealed((value) => !value)}
            aria-pressed={revealed}
            aria-label={`${revealed ? 'Blur' : 'Reveal'} the artwork of ${card.displayTitle}`}
            title={revealed ? 'Blur this artwork again' : 'Reveal this artwork'}
            className="absolute bottom-2 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-medium text-white ring-1 ring-white/30 transition-colors hover:bg-black/85"
          >
            {revealed ? (
              <EyeOff className="h-3 w-3" aria-hidden />
            ) : (
              <Eye className="h-3 w-3" aria-hidden />
            )}
            {revealed ? 'Blur' : 'Reveal'}
          </button>
        ) : null}

        <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-[3cqw] sm:p-2">
          <span className="flex flex-wrap items-center gap-1">
            <span
              className={cn(
                'rounded-md px-1 py-0.5 font-mono text-[clamp(6px,7cqw,11px)] font-bold tabular-nums shadow-sm sm:px-1.5 sm:text-[11px]',
                skin.pill,
              )}
              title={card.rarityLabel}
            >
              {RARITY_CODES[card.rarity]}
            </span>
            {card.editionMonth ? (
              <span
                className="rounded-md bg-slate-950/80 px-1 py-0.5 text-[clamp(5px,5cqw,9px)] font-bold uppercase tracking-wide text-amber-200 shadow-sm sm:px-1.5 sm:text-[9px]"
                title={`Monthly edition: ${card.editionMonth}`}
              >
                {card.editionMonth}
              </span>
            ) : null}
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

      {/* Text and stats retain the standard lower 55% plate. */}
      <div
        data-testid="card-body"
        className="absolute inset-x-0 bottom-0 top-[45%] z-20 flex flex-col"
      >
        <div
          ref={bodyContentRef}
          className="relative flex min-h-0 flex-1 flex-col px-[4cqw] pb-[3cqw] pt-[2cqw] sm:px-2.5 sm:pb-2.5 sm:pt-1.5"
        >
          <h3
            ref={titleRef}
            className={cn(
              'shrink-0 text-center font-bold text-slate-900',
              fitTitle
                ? cn(
                    'leading-tight [overflow-wrap:anywhere]',
                    card.displayTitle.length > FIT_TITLE_LONG_CHARS
                      ? 'text-[clamp(8px,8cqw,11px)]'
                      : 'text-[clamp(9px,9cqw,12px)]',
                  )
                : cn('line-clamp-2 leading-snug', CARD_TYPE[gridDensity].title),
            )}
          >
            {card.displayTitle}
          </h3>
          {detailExcerpt ? (
            <p
              ref={excerptRef}
              className={cn(
                'mt-1 line-clamp-1 min-h-0 flex-1 overflow-hidden px-0.5 text-left text-slate-800',
                CARD_TYPE[gridDensity].excerpt,
                // Safari draws lines a whole number of pixels high. With 21.75 px lines the
                // box below was a few pixels too tall and the top of one more line showed.
                'supports-[line-height:round(1em,1px)]:leading-[round(1.45em,1px)]',
              )}
              // maxHeight in line units guarantees whole lines even where the
              // line-clamp box is not applied to a flex item.
              style={{ WebkitLineClamp: excerptLines, maxHeight: `${excerptLines}lh` }}
            >
              {detailExcerpt}
            </p>
          ) : bodyText && !(fitTitle && titleLines >= 2) ? (
            <p
              className={cn(
                'mt-0.5 min-h-0 overflow-hidden px-0.5 text-center text-slate-800',
                CARD_TYPE[gridDensity].summary,
                summaryClamp,
                CARD_TYPE[gridDensity].summaryTight?.[titleTall ? 1 : 0],
              )}
            >
              {bodyText}
            </p>
          ) : null}

          {tags.length > 0 ? (
            <div
              ref={tagsRef}
              aria-label="Card tags"
              className="mt-[1cqw] flex max-h-[18cqw] shrink-0 flex-wrap content-start gap-[1cqw] overflow-hidden px-0.5 sm:mt-1 sm:max-h-[2.75rem] sm:gap-1"
            >
              {tags.map((entry) => (
                <span
                  key={entry}
                  // The card's paper is light in both themes.
                  style={tagColorStyle(entry, tagColors, '#0f172a')}
                  className="rounded-full border px-[2cqw] py-[0.5cqw] text-[clamp(4px,5cqw,9px)] font-medium leading-tight sm:px-2 sm:py-0.5 sm:text-[10px]"
                >
                  {stripTagHashes(entry)}
                </span>
              ))}
            </div>
          ) : null}

          <div
            ref={footerRef}
            className={cn(
              'mt-auto flex shrink-0 items-center justify-between border-t border-black/20 px-0.5 pb-0.5 pt-[2cqw] font-bold tabular-nums text-slate-900 sm:pt-2',
              // On a phone the grid cards are narrow: attack and defense are what
              // players compare, so they get a bigger share of the width.
              gridDensity === 'small'
                ? 'text-[clamp(6px,7.5cqw,10px)] sm:text-[10px]'
                : 'text-[clamp(7px,8.5cqw,12px)] sm:text-xs',
            )}
          >
            <span
              className="inline-flex items-center gap-[1cqw] sm:gap-1"
              title={`Attack ${card.atk}`}
            >
              <Swords
                className={cn(
                  gridDensity === 'small'
                    ? 'h-[6cqw] w-[6cqw] sm:h-3 sm:w-3'
                    : 'h-[7cqw] w-[7cqw] sm:h-3.5 sm:w-3.5',
                  'text-red-700',
                )}
                aria-hidden
                strokeWidth={2.25}
              />
              {card.atk}
            </span>
            <span
              className="inline-flex items-center gap-[1cqw] sm:gap-1"
              title={
                card.indexedOnly
                  ? 'Defense is measured when card details are loaded'
                  : `Defense ${card.def}`
              }
            >
              <Shield
                className={cn(
                  gridDensity === 'small'
                    ? 'h-[6cqw] w-[6cqw] sm:h-3 sm:w-3'
                    : 'h-[7cqw] w-[7cqw] sm:h-3.5 sm:w-3.5',
                  'text-blue-700',
                )}
                aria-hidden
                strokeWidth={2.25}
              />
              {card.indexedOnly ? '-' : card.def}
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
      {treatment.isShiny ? (
        <span
          data-testid="variant-shiny"
          title="Shiny printing: 1 in 3,000"
          className="rounded-md bg-fuchsia-700 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white shadow-sm"
        >
          SHINY
        </span>
      ) : null}
    </>
  );
}

// Shared with the trade screen's thumbnails (`@/lib/card-monogram`).
export { artworkMonogram };

/**
 * Typographic artwork for cards whose article has no image: a large serif
 * initial over faint ruled lines, like an encyclopedia's drop cap. The
 * standard rarity backplate remains behind it.
 */
export function ArtworkFallback({ label }: { label: string }) {
  const monogram = artworkMonogram(label);
  return (
    <div
      aria-label={`No artwork available for ${label}`}
      role="img"
      data-testid="artwork-fallback"
      className="relative flex h-full items-center justify-center overflow-hidden bg-slate-900/25"
    >
      <div
        aria-hidden
        className="absolute inset-0 opacity-20 [background:repeating-linear-gradient(0deg,rgba(255,255,255,0.5)_0,rgba(255,255,255,0.5)_1px,transparent_1px,transparent_10px)]"
      />
      {monogram ? (
        <span
          aria-hidden
          data-testid="artwork-monogram"
          className="relative font-serif text-[clamp(28px,34cqw,88px)] font-semibold leading-none text-white/90 [filter:drop-shadow(0_2px_8px_rgba(0,0,0,0.6))]"
        >
          {monogram}
        </span>
      ) : (
        <Puzzle
          className="relative h-14 w-14 text-white/80 [filter:drop-shadow(0_1px_6px_rgba(0,0,0,0.8))]"
          strokeWidth={1.5}
          aria-hidden
        />
      )}
    </div>
  );
}
