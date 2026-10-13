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
import {
  Atom,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Compass,
  Crown,
  Landmark,
  Leaf,
  Palette,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';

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

interface PackCoverStyle {
  background: string;
  glow: string;
  Icon: LucideIcon;
  label: string;
}

function coverStyle(item: CarouselItem): PackCoverStyle {
  if (item.id === 'free') {
    return {
      background: 'from-emerald-300 via-teal-700 to-slate-950',
      glow: 'bg-emerald-200/45',
      Icon: BookOpen,
      label: 'OPEN KNOWLEDGE',
    };
  }
  if (item.id === 'pro') {
    return {
      background: 'from-amber-200 via-amber-600 to-violet-950',
      glow: 'bg-amber-100/50',
      Icon: Crown,
      label: 'PREMIUM EDITION',
    };
  }
  if (item.id.includes('starter')) {
    return {
      background: 'from-lime-300 via-emerald-700 to-slate-950',
      glow: 'bg-lime-200/40',
      Icon: Sparkles,
      label: 'FIRST EDITION',
    };
  }
  if (item.id.includes('frontier')) {
    return {
      background: 'from-sky-300 via-blue-700 to-indigo-950',
      glow: 'bg-cyan-200/45',
      Icon: Compass,
      label: 'EXPLORER EDITION',
    };
  }
  if (item.id.includes('vault')) {
    return {
      background: 'from-orange-200 via-amber-600 to-rose-950',
      glow: 'bg-yellow-100/45',
      Icon: Landmark,
      label: 'ARCHIVE EDITION',
    };
  }
  if (/science|tech|quantum|space/i.test(item.name)) {
    return {
      background: 'from-cyan-200 via-blue-700 to-indigo-950',
      glow: 'bg-cyan-100/45',
      Icon: Atom,
      label: 'SCIENCE COLLECTION',
    };
  }
  if (/history|greece|civilization|ancient/i.test(item.name)) {
    return {
      background: 'from-amber-200 via-orange-700 to-red-950',
      glow: 'bg-amber-100/45',
      Icon: Landmark,
      label: 'HISTORY COLLECTION',
    };
  }
  if (/nature|universe|cheese/i.test(item.name)) {
    return {
      background: 'from-lime-200 via-emerald-700 to-teal-950',
      glow: 'bg-lime-100/45',
      Icon: Leaf,
      label: 'NATURE COLLECTION',
    };
  }
  return {
    background: 'from-fuchsia-200 via-violet-700 to-indigo-950',
    glow: 'bg-fuchsia-100/45',
    Icon: Palette,
    label: 'CULTURE COLLECTION',
  };
}

function PackCover({ item }: { item: CarouselItem }) {
  const style = coverStyle(item);
  const Icon = style.Icon;

  return (
    <div
      aria-hidden
      className={cn(
        'relative isolate aspect-[.64] w-[115%] max-w-56 overflow-hidden rounded-xl border border-white/35 bg-gradient-to-br shadow-[0_18px_38px_-14px_rgba(0,0,0,.85)] ring-1 ring-black/30 transition-[filter,box-shadow] duration-500 sm:rounded-2xl',
        style.background,
      )}
    >
      <div className="absolute inset-1 rounded-[.65rem] border border-white/25 sm:rounded-[.9rem]" />
      <div className="absolute inset-0 -z-10 bg-[linear-gradient(145deg,transparent_15%,rgba(255,255,255,.3)_36%,transparent_48%,rgba(255,255,255,.08)_62%,transparent_75%)]" />
      <div className={cn('absolute -right-8 top-10 h-28 w-28 rounded-full blur-2xl', style.glow)} />
      <div className="absolute inset-0 -z-10 opacity-20 [background-image:repeating-linear-gradient(135deg,transparent_0_9px,rgba(255,255,255,.4)_10px,transparent_11px_20px)]" />

      <div className="absolute inset-x-2 top-2 flex items-center justify-between border-b border-white/35 pb-1 text-[7px] font-black tracking-[.16em] text-white drop-shadow sm:inset-x-3 sm:top-3 sm:pb-1.5 sm:text-[9px]">
        <span>WIKIDECKS</span>
        <span className="rounded-sm border border-white/60 bg-black/20 px-1 py-0.5">WD</span>
      </div>

      <div className="absolute inset-x-0 top-[24%] flex justify-center">
        <div className="relative flex aspect-square w-[70%] items-center justify-center rounded-full border border-white/35 bg-black/15 shadow-[0_0_35px_rgba(255,255,255,.12)] backdrop-blur-[2px]">
          <div className="absolute inset-1 rounded-full border border-white/15" />
          <Icon
            className="h-[52%] w-[52%] text-white drop-shadow-[0_4px_8px_rgba(0,0,0,.65)]"
            strokeWidth={1.25}
          />
          <Sparkles className="absolute right-[8%] top-[10%] h-[18%] w-[18%] text-white/90" />
        </div>
      </div>

      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/65 to-transparent px-2 pb-2 pt-10 text-center sm:px-3 sm:pb-3 sm:pt-14">
        <p className="text-[6px] font-bold tracking-[.16em] text-white/75 sm:text-[8px]">
          {style.label}
        </p>
        <p className="mt-1 line-clamp-2 text-[10px] font-black leading-tight text-white drop-shadow sm:text-sm">
          {item.name}
        </p>
        <p className="mt-1 text-[7px] font-semibold uppercase tracking-[.1em] text-white/70 sm:text-[9px]">
          {item.meta.split(' · ')[0]}
        </p>
      </div>

      <div className="absolute inset-x-0 top-0 h-1 bg-white/45" />
      <div className="absolute bottom-0 left-0 right-0 h-1 bg-black/35" />
    </div>
  );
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
            className="flex min-w-0 flex-1 snap-x snap-mandatory overflow-x-auto overscroll-x-contain pb-1 [scrollbar-width:none] before:w-1/3 before:shrink-0 before:content-[''] after:w-1/3 after:shrink-0 after:content-[''] [&::-webkit-scrollbar]:hidden"
            role="radiogroup"
            aria-label="Boosters"
          >
            {items.map((item, i) => {
              const active = i === current;
              const adjacent =
                items.length > 1 &&
                (i === (current - 1 + items.length) % items.length ||
                  i === (current + 1) % items.length);
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  tabIndex={active ? 0 : -1}
                  onClick={() => jump(i)}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowLeft') {
                      event.preventDefault();
                      step(-1);
                    } else if (event.key === 'ArrowRight') {
                      event.preventDefault();
                      step(1);
                    }
                  }}
                  className={cn(
                    'relative flex w-1/3 shrink-0 snap-center flex-col items-center px-1 py-3 text-center transition-[opacity,transform,filter] duration-500 ease-out sm:px-2 sm:py-4',
                    active
                      ? 'z-20 scale-100 opacity-100'
                      : adjacent
                        ? 'z-10 scale-[.78] opacity-55 grayscale-[.2] hover:scale-[.82] hover:opacity-80'
                        : 'scale-[.7] opacity-0',
                  )}
                >
                  <PackCover item={item} />
                  <span
                    className={cn(
                      'mt-2 block w-full truncate text-[10px] font-bold sm:text-sm',
                      active ? 'text-white' : 'text-slate-300',
                    )}
                  >
                    {item.name}
                  </span>
                  <span className="mt-0.5 block w-full truncate font-mono text-[8px] uppercase tabular-nums text-slate-500 sm:text-[10px]">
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
 * Central stage for the pack page: a three-pack cover carousel centers
 * the active pack, with its neighbors faded behind it, over the selected
 * booster panel.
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
