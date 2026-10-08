'use client';

/**
 * components/booster-reveal.tsx
 * ---------------------------------------------------------------------------
 * Step-by-step card reveal for an already-decided pack opening.
 *
 * This component is deliberately *presentational*: it performs no requests and
 * knows nothing about coins, sessions or purchase. The data arrives as a prop,
 * already computed by the server (see `pack-purchase-panel.tsx`, which owns
 * the paid flow), so the animation cannot desynchronise from what was actually
 * minted and nothing happens over the network mid-reveal.
 *
 * ## Flow
 *
 * Closed pack → one card at a time on a dark stage (`Card i / n`, arrows +
 * progress dots, progressive CTA) → full-grid summary with a link out to
 * the collection. A new `opening.seed` resets the whole sequence.
 */

import { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { BookMarked, ChevronLeft, ChevronRight, PackageOpen, Sparkles } from 'lucide-react';

import type { PackOpening } from '@/lib/packs';
import { RARITY_LABELS, rarityRank, type RarityTier } from '@/lib/scoring';
import { cn } from '@/lib/cn';

import { WikiCard, ArtworkFallback, cardSkin, ARTWORK_POSITION, VariantBadges } from './wiki-card';
import { STANDARD_VARIANT, type CardVariant } from '@/lib/cards/variants';
import type { DisplayCard } from '@/lib/card-types';
import { RARITY_CODES } from '@/lib/scoring';
import { Shield, Star, Swords } from 'lucide-react';

interface BoosterRevealProps {
  /** The opening to reveal. Changing it resets the animation. */
  opening: PackOpening;
}

export function BoosterReveal({ opening }: BoosterRevealProps) {
  const [started, setStarted] = useState(false);
  const [index, setIndex] = useState(0);
  const [collected, setCollected] = useState(false);

  const total = opening.cards.length;

  // A new purchase is a new seed, so reset the reveal to the closed pack.
  useEffect(() => {
    setStarted(false);
    setIndex(0);
    setCollected(false);
  }, [opening.seed]);

  const goTo = useCallback(
    (next: number) => {
      if (total === 0) return;
      setIndex(Math.min(Math.max(next, 0), total - 1));
    },
    [total],
  );

  const remaining = total - 1 - index;

  const bestRarity = (() => {
    let best: RarityTier | null = null;
    for (const rarity of opening.deliveredRarities) {
      if (!best || rarityRank(rarity) > rarityRank(best)) best = rarity;
    }
    return best;
  })();

  if (total === 0) {
    return (
      <div className="panel p-8 text-center">
        <p className="text-sm text-slate-400">
          {opening.notice ?? 'No cards came out of this pack.'}
        </p>
      </div>
    );
  }

  if (!started) {
    return (
      <div className="flex flex-col items-center gap-4">
        <button
          type="button"
          onClick={() => setStarted(true)}
          className="flex h-56 w-40 flex-col items-center justify-center gap-3 rounded-xl border border-blue-500/40 bg-gradient-to-br from-blue-600/40 to-violet-700/30 shadow-card transition-transform hover:scale-[1.03]"
        >
          <PackageOpen className="h-10 w-10 text-white/80" aria-hidden />
          <span className="text-sm font-semibold text-white">{opening.pack.name}</span>
          <span className="text-xs text-white/60">{total} cards inside</span>
        </button>
        <p className="text-xs text-slate-500">Click the pack to reveal the first card.</p>
      </div>
    );
  }

  if (!collected) {
    const card = opening.cards[index];
    if (!card) return null;
    return (
      <div
        className="rounded-2xl bg-black/60 px-4 py-6 sm:px-8"
        role="region"
        aria-label="Card reveal"
      >
        {/* Progress indicator. */}
        <p className="text-center font-mono text-sm tabular-nums text-slate-400" aria-live="polite">
          Card <span className="font-bold text-emerald-400">{index + 1}</span> / {total}
        </p>

        {/* Single focused card. */}
        <div key={`${opening.seed}-${card.id}-${index}`} className="mx-auto mt-4 max-w-[19rem]">
          <RevealCard card={card} variant={opening.variants[index]} />
        </div>

        {/* Carousel controls: arrows with progress dots between. */}
        <div className="mt-5 flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={() => goTo(index - 1)}
            disabled={index === 0}
            aria-label="Previous card"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-slate-200 ring-1 ring-inset ring-white/15 transition-all hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-white/10"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden />
          </button>

          <div
            className="flex items-center gap-2"
            role="img"
            aria-label={`Card ${index + 1} of ${total}`}
          >
            {opening.cards.map((_, dot) => (
              <button
                key={dot}
                type="button"
                onClick={() => goTo(dot)}
                aria-label={`Go to card ${dot + 1}`}
                className={cn(
                  'h-2.5 w-2.5 rounded-full transition-colors',
                  dot === index
                    ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,255,150,0.8)]'
                    : 'bg-white/20 hover:bg-white/40',
                )}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={() => goTo(index + 1)}
            disabled={index === total - 1}
            aria-label="Next card"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-slate-200 ring-1 ring-inset ring-white/15 transition-all hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-white/10"
          >
            <ChevronRight className="h-5 w-5" aria-hidden />
          </button>
        </div>

        {/* Progressive CTA: counts down, then collects. */}
        <div className="mt-5 flex justify-center">
          <button
            type="button"
            onClick={() => {
              if (remaining > 0) goTo(index + 1);
              else setCollected(true);
            }}
            className="rounded-xl bg-emerald-500 px-8 py-3 text-sm font-bold text-emerald-950 shadow-[0_0_24px_-6px_rgba(52,211,153,0.7)] transition-transform hover:scale-[1.03]"
          >
            {remaining > 0
              ? `${remaining} remaining card${remaining === 1 ? '' : 's'}`
              : 'Collect all'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-400">
        <Sparkles className="h-4 w-4 text-amber-400" aria-hidden />
        <span>
          Opened <span className="font-medium text-white">{opening.pack.name}</span>
        </span>
        <span className="text-xs text-slate-600">seed</span>
        <code className="rounded bg-surface-sunken px-1.5 py-0.5 font-mono text-xs text-slate-400">
          {opening.seed}
        </code>
        {bestRarity ? (
          <span>
            · best pull <span className="font-medium text-white">{RARITY_LABELS[bestRarity]}</span>
          </span>
        ) : null}
      </div>

      {opening.downgraded ? (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          This pool has no cards in every tier, so a few pulls came in below their rolled rarity.
          You are never given a rarer card than the published odds promise.
        </p>
      ) : null}

      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {opening.cards.map((card, cardIndex) => (
          <li key={`${opening.seed}-${card.id}-${cardIndex}`}>
            <WikiCard card={card} interactive={false} variant={opening.variants[cardIndex]} />
          </li>
        ))}
      </ul>

      <div className="flex justify-center">
        <Link href="/collection" className="btn-primary">
          <BookMarked className="h-4 w-4" aria-hidden />
          View in collection
        </Link>
      </div>
    </div>
  );
}

/**
 * Single-card focus face for the carousel: the shared pastel skin, code
 * pill, favourite star, artwork with watermark fallback, title plus a short
 * article extract, a divider, and a red-ATK / blue-DEF footer.
 *
 * Variant treatments ride along: shiny inverts the photo under a foil
 * sweep, full art drops a scrim behind light text, and both add pills.
 */
function RevealCard({ card, variant }: { card: DisplayCard; variant?: CardVariant }) {
  const skin = cardSkin(card.rarity);
  const treatment = variant ?? STANDARD_VARIANT;

  return (
    <article
      aria-label={`${card.displayTitle}, ${card.rarityLabel}`}
      className={cn(
        'flex flex-col overflow-hidden rounded-2xl border-2 shadow-card',
        skin.body,
        skin.frame,
        treatment.isShiny && 'ring-2 ring-fuchsia-300/70',
      )}
    >
      <div className="relative aspect-[8/3] w-full overflow-hidden bg-white/40">
        {card.imageUrl ? (
          <Image
            src={card.imageUrl}
            alt={card.displayTitle}
            fill
            sizes="400px"
            style={{ objectPosition: ARTWORK_POSITION }}
            className={cn(
              'object-cover',
              treatment.isShiny && '[filter:invert(1)_hue-rotate(180deg)]',
            )}
            priority
          />
        ) : (
          <ArtworkFallback label={card.displayTitle} />
        )}

        {treatment.isFullArt ? (
          <div
            aria-hidden
            className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/25"
          />
        ) : null}
        {treatment.isShiny ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-[linear-gradient(115deg,transparent_30%,rgba(255,255,255,0.35)_45%,rgba(190,160,255,0.45)_50%,rgba(255,255,255,0.35)_55%,transparent_70%)] bg-[length:250%_100%] motion-safe:animate-foil"
          />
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
          <span
            role="img"
            aria-label={card.isFavorite ? 'Favourited' : 'Not favourited'}
            className="rounded-md bg-white/70 p-1 shadow-sm backdrop-blur-sm"
          >
            <Star
              className={cn('h-4 w-4', card.isFavorite ? 'text-amber-500' : 'text-slate-900/30')}
              aria-hidden
              fill={card.isFavorite ? 'currentColor' : 'none'}
            />
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col px-3 pb-3 pt-2">
        <h3 className={cn('line-clamp-1 text-center text-base font-bold leading-snug', skin.ink)}>
          {card.displayTitle}
        </h3>
        {card.snippet ? (
          <p className="mt-1 line-clamp-3 min-h-[3.75rem] px-1 text-center text-xs leading-relaxed text-slate-700">
            {card.snippet}
          </p>
        ) : null}

        {card.categories.slice(0, 3).length > 0 ? (
          <ul className="mt-1.5 flex flex-wrap justify-center gap-1">
            {card.categories.slice(0, 3).map((category) => (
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

        <hr className="mx-0.5 mb-2 mt-2 border-black/15" />

        <div className="mt-auto flex items-center justify-between px-2 pb-1 font-mono text-sm font-bold tabular-nums">
          <span
            className="inline-flex items-center gap-1.5 text-red-600"
            title={`Attack ${card.atk}`}
          >
            <Swords className="h-4 w-4" aria-hidden fill="currentColor" />
            {card.atk}
          </span>
          <span
            className="inline-flex items-center gap-1.5 text-blue-700"
            title={`Defense ${card.def}`}
          >
            <Shield className="h-4 w-4" aria-hidden fill="currentColor" />
            {card.def}
          </span>
        </div>
      </div>
    </article>
  );
}
