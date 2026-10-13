'use client';

/**
 * components/pack-carousel.tsx
 * ---------------------------------------------------------------------------
 * The pack stage: a swipeable booster strip over a central illustration,
 * cycled with arrows on desktop and touch scroll on mobile.
 *
 * `PackCarousel` is the pure selection strip (order, wrap-around,
 * `aria-current`) - the contract the tests pin. Chips are radios in a
 * CSS scroll-snap row (no gesture library): swiping scrolls, the strip
 * reports the centered chip, arrows and taps jump. `PackShowcase` composes
 * it with the central artwork and the existing open panels (free, paid,
 * themed, PRO), so all purchase/reveal logic stays where it was: only the
 * selection chrome is new. Panels key by item id so switching boosters
 * resets their reveal state instead of showing a stale opening.
 */

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Crown } from 'lucide-react';

import type { PackDefinition } from '@/lib/packs';
import type { ThemedPack } from '@/lib/packs/themed';
import { formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { StandardBoostersPanel } from './standard-boosters-panel';
import { PackPurchasePanel } from './pack-purchase-panel';
import { ThemedPacksPanel } from './themed-packs-panel';
import { TurnstileChallengeProvider } from './turnstile-widget';

export interface CarouselItem {
  id: string;
  name: string;
  meta: string;
}

/**
 * Swipe selection strip: arrows cycle with wrap-around, chips jump
 * directly, touch scrolling reports the centered chip back.
 *
 * Controlled (index lives with the caller) so the order/wrap contract is
 * testable without mounting any purchase logic. Programmatic jumps scroll
 * the strip; user scrolls are measured (nearest chip to center) and echoed
 * through `onIndex`, guarded so the echo never fights the jump.
 */
export function PackCarousel({
  items,
  index,
  onIndex,
}: {
  items: readonly CarouselItem[];
  index: number;
  onIndex: (next: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const echoLock = useRef(false);
  const current = items.length === 0 ? 0 : index % items.length;

  function step(delta: 1 | -1) {
    onIndex((current + delta + items.length) % items.length);
  }

  function scrollToChild(position: number) {
    const track = trackRef.current;
    const child = track?.children[position] as HTMLElement | undefined;
    // jsdom (and very old browsers) have no `scrollTo`: selection still
    // works, only the animated glide is skipped.
    if (!track || !child || typeof track.scrollTo !== 'function') return;
    echoLock.current = true;
    track.scrollTo({
      left: child.offsetLeft - track.clientWidth / 2 + child.clientWidth / 2,
      behavior: 'smooth',
    });
    window.setTimeout(() => {
      echoLock.current = false;
    }, 350);
  }

  function jump(position: number) {
    onIndex(position);
    scrollToChild(position);
  }

  function onScroll() {
    if (echoLock.current) return;
    const track = trackRef.current;
    if (!track || track.children.length === 0) return;
    const center = track.scrollLeft + track.clientWidth / 2;
    let best = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    Array.from(track.children).forEach((node, position) => {
      const child = node as HTMLElement;
      const distance = Math.abs(child.offsetLeft + child.clientWidth / 2 - center);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = position;
      }
    });
    if (best !== current) onIndex(best);
  }

  // External index changes (arrows) keep the active chip in view.
  useEffect(() => {
    const track = trackRef.current;
    const child = track?.children[current] as HTMLElement | undefined;
    if (!track || !child || typeof track.scrollTo !== 'function') return;
    const target = child.offsetLeft - track.clientWidth / 2 + child.clientWidth / 2;
    if (Math.abs(track.scrollLeft - target) > 4) {
      echoLock.current = true;
      track.scrollTo({ left: target, behavior: 'smooth' });
      const timer = window.setTimeout(() => {
        echoLock.current = false;
      }, 350);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [current]);

  return (
    <div className="flex items-center gap-2" role="group" aria-label="Choose a booster">
      {items.length === 0 ? null : (
        <>
          <button
            type="button"
            onClick={() => step(-1)}
            aria-label="Previous booster"
            className="hidden shrink-0 rounded-xl border border-surface-border bg-surface-raised/60 p-2.5 text-slate-300 transition-colors hover:border-slate-500 hover:text-white md:block"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden />
          </button>
          <div
            ref={trackRef}
            onScroll={onScroll}
            className="flex min-w-0 flex-1 snap-x snap-mandatory gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            role="radiogroup"
            aria-label="Boosters"
          >
            {items.map((item, i) => {
              const active = i === current;
              const accents = [
                'from-blue-500/75 via-indigo-500/40 to-slate-950',
                'from-emerald-400/70 via-teal-600/40 to-slate-950',
                'from-violet-500/75 via-fuchsia-500/40 to-slate-950',
                'from-amber-400/75 via-orange-600/40 to-slate-950',
              ];
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => jump(i)}
                  className={cn(
                    'group w-28 shrink-0 snap-center rounded-2xl border p-2 text-left transition-[opacity,transform,border-color,box-shadow] duration-500 ease-out sm:w-36 md:w-40',
                    active
                      ? 'z-10 scale-100 border-white/35 bg-white/5 opacity-100 shadow-[0_12px_40px_-18px_rgba(129,140,248,.75)] ring-1 ring-white/20'
                      : 'scale-[.9] border-surface-border/70 bg-surface-raised/40 opacity-50 hover:scale-[.94] hover:opacity-80',
                  )}
                >
                  <span
                    className={cn(
                      'relative mx-auto flex h-20 w-full items-center justify-center overflow-hidden rounded-xl border border-white/15 bg-gradient-to-br transition-all duration-500 sm:h-24',
                      accents[i % accents.length],
                      active ? 'saturate-125' : 'saturate-50',
                    )}
                    aria-hidden
                  >
                    <span className="absolute inset-x-0 top-0 h-1.5 bg-white/30" />
                    <span className="absolute inset-y-0 left-3 w-px bg-white/10" />
                    <span className="absolute inset-y-0 right-3 w-px bg-white/10" />
                    <span className="absolute inset-0 bg-[linear-gradient(115deg,transparent_20%,rgba(255,255,255,.15)_45%,transparent_68%)]" />
                    <span
                      className={cn(
                        'relative text-xl font-black tracking-[.18em] text-white drop-shadow-lg sm:text-2xl',
                        active && 'scale-110 transition-transform duration-500',
                      )}
                    >
                      W
                    </span>
                  </span>
                  <span
                    className={cn(
                      'mt-2 block truncate text-center text-xs font-semibold sm:text-sm',
                      active ? 'text-white' : 'text-slate-300',
                    )}
                  >
                    {item.name}
                  </span>
                  <span className="mt-0.5 block truncate text-center font-mono text-[9px] uppercase tabular-nums text-slate-500 sm:text-[10px]">
                    {item.meta}
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => step(1)}
            aria-label="Next booster"
            className="hidden shrink-0 rounded-xl border border-surface-border bg-surface-raised/60 p-2.5 text-slate-300 transition-colors hover:border-slate-500 hover:text-white md:block"
          >
            <ChevronRight className="h-5 w-5" aria-hidden />
          </button>
          <span
            className="hidden shrink-0 font-mono text-xs tabular-nums text-slate-500 sm:block"
            aria-label={`Booster ${current + 1} of ${items.length}`}
          >
            {current + 1} / {items.length}
          </span>
        </>
      )}
    </div>
  );
}

type StageSelection =
  | { kind: 'free'; id: string; name: string; meta: string }
  | { kind: 'paid'; id: string; name: string; meta: string; pack: PackDefinition }
  | { kind: 'themed'; id: string; name: string; meta: string; theme: ThemedPack }
  | { kind: 'pro'; id: string; name: string; meta: string };

/**
 * Central stage for the pack page: the swipe strip on top, the active
 * pack's name and card-count tag over one glowing illustration in the
 * middle, and the selected booster panel below.
 */
export function PackShowcase({
  packs,
  themes,
  featured,
  initialPackId,
}: {
  packs: readonly PackDefinition[];
  themes: readonly ThemedPack[];
  featured: ThemedPack;
  initialPackId: string | null;
}) {
  const selections: StageSelection[] = [
    { kind: 'free', id: 'free', name: 'Standard Booster', meta: '5 cards · stockpiles to 10' },
    ...packs.map((pack) => ({
      kind: 'paid' as const,
      id: `pack:${pack.id}`,
      name: pack.name,
      meta: `${pack.cardCount} cards · ${formatWikicoins(pack.cost)}`,
      pack,
    })),
    ...themes.map((theme) => ({
      kind: 'themed' as const,
      id: `theme:${theme.slug}`,
      name: theme.name,
      meta: `${theme.cardCount} cards · ${formatWikicoins(theme.cost)}`,
      theme,
    })),
    ...(themes.some((theme) => theme.slug === featured.slug)
      ? []
      : [
          {
            kind: 'themed' as const,
            id: `theme:${featured.slug}`,
            name: `${featured.name} (Spotlight)`,
            meta: `${featured.cardCount} cards · ${formatWikicoins(featured.cost)}`,
            theme: featured,
          },
        ]),
    {
      kind: 'pro',
      id: 'pro',
      name: 'WikiDecks PRO',
      meta: 'Daily 15-card pack',
    },
  ];

  const initialIndex = Math.max(
    0,
    selections.findIndex((entry) => entry.id === `pack:${initialPackId}`),
  );
  const [index, setIndex] = useState(initialIndex);
  const [isOpening, setIsOpening] = useState(false);
  const current = selections[index % selections.length]!;
  const selectPack = (nextIndex: number) => {
    setIsOpening(false);
    setIndex(nextIndex);
  };

  return (
    <TurnstileChallengeProvider>
      <div className={isOpening ? '' : 'space-y-4 md:space-y-6'}>
        {isOpening ? null : <PackCarousel items={selections} index={index} onIndex={selectPack} />}

        {/* ------------------------------------------------------ Central stage */}
        <section
          aria-label={`${current.name} stage`}
          className={isOpening ? '' : 'space-y-3 md:space-y-4'}
        >
          {isOpening ? null : <PackStageArt title={current.name} subtitle={current.meta} />}
          {current.kind === 'free' ? (
            <StandardBoostersPanel key="free" onOpeningChange={setIsOpening} />
          ) : current.kind === 'paid' ? (
            <PackPurchasePanel
              key={current.id}
              pack={current.pack}
              onOpeningChange={setIsOpening}
            />
          ) : current.kind === 'themed' ? (
            <ThemedPacksPanel
              key={current.id}
              themes={[current.theme]}
              onOpeningChange={setIsOpening}
            />
          ) : (
            <section
              aria-label="WikiDecks PRO"
              className="rounded-2xl border border-violet-500/40 bg-gradient-to-br from-violet-600/20 via-surface to-surface p-5 shadow-[0_0_40px_-10px_rgba(139,92,246,0.5)]"
            >
              <h2 className="inline-flex items-center gap-2 text-base font-bold text-white">
                <Crown className="h-5 w-5 text-amber-300" aria-hidden />
                WikiDecks PRO
              </h2>
              <ul className="mt-2 grid gap-1.5 text-sm text-slate-300 sm:grid-cols-2">
                <li>15-card premium pack, claimable daily</li>
                <li>Free pack every 3 minutes instead of 10</li>
                <li>10 auction slots instead of 5</li>
                <li>Full 30-day market history and price charts</li>
              </ul>
              <Link href="/pro" className="btn-primary mt-4 inline-flex">
                <Crown className="h-4 w-4" aria-hidden />
                Get PRO - $9.99 USD/month
              </Link>
            </section>
          )}
        </section>
      </div>
    </TurnstileChallengeProvider>
  );
}

/**
 * Central pack illustration with the glow, pure CSS. The name and
 * card-count tag above the graphic always track the carousel selection,
 * so the stage reads as one focused pack on every viewport. The wrapper
 * artwork drops into one place when per-pack art ships.
 */
export function PackStageArt({
  title,
  subtitle,
  hideCaption = false,
}: {
  title: string;
  subtitle?: string | null;
  hideCaption?: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-2 text-center md:gap-3">
      {hideCaption ? null : (
        <div>
          <p className="text-base font-bold text-white md:text-lg">{title}</p>
          {subtitle ? (
            <p className="font-mono text-[11px] uppercase tabular-nums text-slate-400 md:text-xs">
              {subtitle}
            </p>
          ) : null}
        </div>
      )}
      <div className="w-44 shrink-0 -rotate-3" aria-hidden>
        <div className="overflow-hidden rounded-2xl bg-gradient-to-b from-slate-200 via-slate-100 to-slate-300 shadow-[0_18px_50px_-12px_rgba(139,92,246,0.55)] ring-1 ring-white/40">
          <div className="h-3 bg-[repeating-linear-gradient(45deg,#cbd5e1_0_6px,#94a3b8_6px_12px)]" />
          <div className="relative px-4 py-6 text-center">
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/60 via-transparent to-violet-300/30" />
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-violet-600 text-2xl font-bold text-white shadow-card">
              W
            </span>
            <p className="mt-2 text-xs font-black tracking-[0.2em] text-slate-700">WIKIDEX</p>
            <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
              5 cards
            </p>
          </div>
          <div className="h-3 bg-[repeating-linear-gradient(-45deg,#cbd5e1_0_6px,#94a3b8_6px_12px)]" />
        </div>
      </div>
    </div>
  );
}
