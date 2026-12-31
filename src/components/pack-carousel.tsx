'use client';

/**
 * components/pack-carousel.tsx
 * ---------------------------------------------------------------------------
 * The pack stage: a circular carousel of booster covers,
 * cycled with arrows on desktop and touch scroll on mobile.
 *
 * `PackCarousel` is the pure selection strip (order, wrap-around,
 * `aria-checked`) - the contract the tests pin. Covers are radios on a
 * circular stage: swipes, arrows and taps update one controlled selection. `PackShowcase` composes
 * it with the central artwork and the existing open panels (free, themed,
 * monthly, PRO), so purchase and reveal logic stays in the panels: only the
 * selection chrome is new. Panels key by item id so switching boosters
 * resets their reveal state instead of showing a stale opening.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  Atom,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Compass,
  Crown,
  Landmark,
  Leaf,
  Palette,
  Sparkles,
  X,
  type LucideIcon,
} from 'lucide-react';

import type { PackOpening } from '@/lib/packs';
import { readPendingPackOpening, takeInterruptedPackRequest } from '@/lib/pack-opening-resume';
import { warmPackRipSounds } from '@/lib/audio';
import type { ThemedPack } from '@/lib/packs/themed';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { fetchRotationProgress, getCollection, type RotationProgress } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { packUnlockHint } from '@/lib/pack-unlock';
import { serverNow } from '@/lib/server-clock';
import { useVisiblePolling } from '@/lib/use-visible-polling';
import { moveWithArrows } from '@/components/keyboard-groups';
import { NeedCoinsLink } from './need-coins-link';
import { usePlayer } from './player-provider';

import { loadPackEngine, PackOpener3D } from './pack-opener-3d';
import {
  monthlyPackArt,
  PRO_PACK_ART,
  STANDARD_PACK_ART,
  themedPackArt,
  type PackArt,
  flatCoverSrcSet,
} from '@/lib/packs/pack-art';
import { StandardBoostersPanel } from './standard-boosters-panel';
import { ThemedPacksPanel } from './themed-packs-panel';
import { ProDailyPackPanel } from './pro-daily-pack-panel';
import { ProCard } from './pro-card';
import { TurnstileChallengeProvider } from './turnstile-widget';
import { BoosterReveal } from './booster-reveal';
import { MonthlyPackPanel } from './monthly-packs-panel';
import { PACK_LINE_HEIGHT, PACK_TRACK_HEIGHT } from './pack-stage-size';
import { MonthlyPackHelp, ProPackHelp, StandardPackHelp } from './pack-info-windows';
import { useToast } from './toast-provider';
import { ModalShell } from './modal-shell';
import { useBackToClose } from './use-back-to-close';
import { usePackShelf } from './use-pack-shelf';
import { packShop, utcDay, type PackShop } from '@/lib/packs/shop';
import {
  MONTHLY_PACK_CARD_COUNT,
  MONTHLY_PACK_COST,
  type MonthlyEdition,
} from '@/lib/packs/monthly';

export interface CarouselItem {
  id: string;
  name: string;
  meta: string;
  /** The usual price and this player's lower one, shown in place of `meta`. */
  sale?: { from: number; to: number };
  /** Replaces the cover's edition label, e.g. for this week's featured theme. */
  coverLabel?: string;
  /** `YYYY-MM` of a monthly edition: its cover shows the month instead of an icon. */
  month?: string;
  /** Art of the real 3D pack; packs without it get a procedural flat cover. */
  art?: PackArt;
  /** Cards sealed inside, which sets how full the 3D pack looks. */
  cardCount?: number;
}

interface PackCoverStyle {
  background: string;
  glow: string;
  Icon: LucideIcon;
  label: string;
}

function coverStyle(item: CarouselItem): PackCoverStyle {
  const style = baseCoverStyle(item);
  return item.coverLabel ? { ...style, label: item.coverLabel } : style;
}

/** One colorway per calendar month, so the three editions on sale never look alike. */
const MONTHLY_COVERS: readonly Pick<PackCoverStyle, 'background' | 'glow'>[] = [
  { background: 'from-slate-100 via-slate-500 to-slate-950', glow: 'bg-white/50' },
  { background: 'from-rose-200 via-rose-600 to-purple-950', glow: 'bg-rose-100/45' },
  { background: 'from-lime-200 via-green-600 to-emerald-950', glow: 'bg-lime-100/45' },
  { background: 'from-pink-200 via-fuchsia-600 to-violet-950', glow: 'bg-pink-100/45' },
  { background: 'from-yellow-200 via-lime-600 to-teal-950', glow: 'bg-yellow-100/45' },
  { background: 'from-cyan-200 via-teal-600 to-blue-950', glow: 'bg-cyan-100/45' },
  { background: 'from-amber-200 via-red-600 to-rose-950', glow: 'bg-amber-100/45' },
  { background: 'from-yellow-200 via-orange-600 to-amber-950', glow: 'bg-yellow-100/50' },
  { background: 'from-emerald-200 via-teal-700 to-slate-950', glow: 'bg-emerald-100/45' },
  { background: 'from-orange-200 via-orange-700 to-stone-950', glow: 'bg-orange-100/45' },
  { background: 'from-violet-200 via-purple-700 to-slate-950', glow: 'bg-violet-100/45' },
  { background: 'from-red-200 via-red-700 to-emerald-950', glow: 'bg-red-100/45' },
];

function baseCoverStyle(item: CarouselItem): PackCoverStyle {
  if (item.month) {
    const monthIndex = Number(item.month.slice(5, 7)) - 1;
    return {
      ...(MONTHLY_COVERS[monthIndex] ?? MONTHLY_COVERS[0]!),
      Icon: CalendarDays,
      label: 'MONTHLY EDITION',
    };
  }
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
      label: 'THEMED BOOSTER PACK',
    };
  }
  if (/history|greece|civilization|ancient/i.test(item.name)) {
    return {
      background: 'from-amber-200 via-orange-700 to-red-950',
      glow: 'bg-amber-100/45',
      Icon: Landmark,
      label: 'THEMED BOOSTER PACK',
    };
  }
  if (/nature|universe|cheese/i.test(item.name)) {
    return {
      background: 'from-lime-200 via-emerald-700 to-teal-950',
      glow: 'bg-lime-100/45',
      Icon: Leaf,
      label: 'THEMED BOOSTER PACK',
    };
  }
  return {
    background: 'from-fuchsia-200 via-violet-700 to-indigo-950',
    glow: 'bg-fuchsia-100/45',
    Icon: Palette,
    label: 'THEMED BOOSTER PACK',
  };
}

// Packs are the first thing on this page: fetch the 3D engine with it, not after.
if (typeof window !== 'undefined') void loadPackEngine().catch(() => undefined);

/**
 * A pack with its own art (Standard Booster, weekly themes, PRO) shows as the
 * real 3D pack. Phones cap how many WebGL scenes run at once, so only the
 * centered pack and its two neighbors (`live`) render in 3D; the rest show
 * the same front art as a flat image. Without WebGL (old devices, blocked
 * GPU, lost context) the cover falls back to that flat image too.
 */
function Pack3DCover({ art, cardCount, live }: { art: PackArt; cardCount: number; live: boolean }) {
  const [flat, setFlat] = useState(false);
  return (
    <div
      aria-hidden
      className="relative isolate aspect-[.64] max-h-[17.1875rem] min-h-0 w-auto max-w-44 flex-1 overflow-hidden tall:max-h-[24rem] tall:max-w-60"
    >
      {flat || !live ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={art.front}
          srcSet={flatCoverSrcSet(art.front)}
          sizes="(min-width: 640px) and (min-height: 950px) 240px, 176px"
          alt=""
          className="h-full w-full object-contain"
          draggable={false}
          loading="lazy"
        />
      ) : (
        <PackOpener3D
          // Another monthly edition picked under the same cover swaps its art: remount to load it.
          key={art.front}
          frontSrc={art.front}
          backSrc={art.back}
          cardCount={cardCount}
          interactive={false}
          holo={0.6}
          className="h-full w-full"
          onFail={() => setFlat(true)}
        />
      )}
    </div>
  );
}

function PackCover({ item, live = true }: { item: CarouselItem; live?: boolean }) {
  if (item.art) {
    return <Pack3DCover art={item.art} cardCount={item.cardCount ?? 5} live={live} />;
  }

  const style = coverStyle(item);
  const Icon = style.Icon;

  return (
    <div
      aria-hidden
      className={cn(
        'relative isolate aspect-[.64] max-h-[17.1875rem] min-h-0 w-auto max-w-44 flex-1 overflow-hidden rounded-xl border border-white/35 bg-gradient-to-br shadow-[0_18px_38px_-14px_rgba(0,0,0,.85)] ring-1 ring-black/30 transition-[filter,box-shadow] duration-500 tall:max-h-[24rem] tall:max-w-60 sm:rounded-2xl',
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
          {item.month ? (
            <MonthMedallion month={item.month} />
          ) : (
            <Icon
              className="h-[52%] w-[52%] text-white drop-shadow-[0_4px_8px_rgba(0,0,0,.65)]"
              strokeWidth={1.25}
            />
          )}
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

const MONTH_ABBREVIATIONS = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
] as const;

/** A monthly edition's cover centers its month and year, like a calendar page. */
function MonthMedallion({ month }: { month: string }) {
  const abbreviation = MONTH_ABBREVIATIONS[Number(month.slice(5, 7)) - 1] ?? '';
  return (
    <div className="flex flex-col items-center leading-none text-white drop-shadow-[0_4px_8px_rgba(0,0,0,.65)]">
      <CalendarDays className="mb-1 h-3 w-3 opacity-80 sm:h-4 sm:w-4" strokeWidth={1.5} />
      <span className="text-xl font-black tracking-[.08em] sm:text-3xl">{abbreviation}</span>
      <span className="mt-1 text-[8px] font-bold tracking-[.3em] text-white/85 sm:text-[11px]">
        {month.slice(0, 4)}
      </span>
    </div>
  );
}

/** Circular layout keeps the selected cover in the center, including at the wrap boundary. */
export function packOffset(position: number, current: number, count: number): number {
  if (count <= 1) return 0;
  const halfway = Math.floor(count / 2);
  return ((position - current + halfway + count) % count) - halfway;
}

/**
 * A controlled circular carousel. Each cover moves relative to the selected
 * index; only the distant, invisible covers wrap across the stage. Visible
 * covers always travel one slot, including the last-to-first transition.
 * There is no scroll-position feedback to fight the actual selection.
 */
export function PackCarousel({
  items,
  index,
  onIndex,
  onOpen,
  onCoverTap,
  arriving = false,
}: {
  items: readonly CarouselItem[];
  index: number;
  onIndex: (next: number) => void;
  /** Tapping the centered cover opens that pack. */
  onOpen?: () => void;
  /**
   * Sees every tap on a cover first. Returning true means the tap was
   * handled (e.g. the PRO window): the cover is still centered, never opened.
   */
  onCoverTap?: (item: CarouselItem) => boolean;
  /** The packs beside the centered one slide in from the edges. */
  arriving?: boolean;
}) {
  const gesture = useRef<{ x: number; y: number } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const suppressClickUntil = useRef(0);
  const current = items.length === 0 ? 0 : ((index % items.length) + items.length) % items.length;

  function step(delta: 1 | -1) {
    if (items.length > 1) onIndex((current + delta + items.length) % items.length);
  }

  return (
    // No background/border of its own - it sits inside the page's stage
    // card (see `app/pack/page.tsx`), which now provides the glow/split
    // backdrop for the whole stage, not just this strip. A fixed responsive
    // track height keeps the covers close to the heading and the selected-pack
    // actions below. Restock and upgrade actions extend the page without
    // changing the cover size.
    <div className="relative flex shrink-0 flex-col" role="group" aria-label="Choose a booster">
      {items.length === 0 ? null : (
        <>
          <div
            ref={stageRef}
            className={cn(
              'relative isolate shrink-0 touch-pan-y overflow-hidden',
              PACK_TRACK_HEIGHT,
            )}
            role="radiogroup"
            aria-label="Packs"
            onTouchStart={(event) => {
              const touch = event.touches[0];
              if (touch) gesture.current = { x: touch.clientX, y: touch.clientY };
            }}
            onTouchEnd={(event) => {
              const start = gesture.current;
              gesture.current = null;
              const touch = event.changedTouches[0];
              if (!start || !touch) return;
              const dx = touch.clientX - start.x;
              const dy = touch.clientY - start.y;
              if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) {
                event.preventDefault();
                suppressClickUntil.current = Date.now() + 350;
                step(dx < 0 ? 1 : -1);
              }
            }}
            onTouchCancel={() => {
              gesture.current = null;
            }}
          >
            {/* Scoped to the track's own box (not the page's stage card,
                which is taller and whose header pushes this off-center) so
                the glow always lights up the booster covers themselves,
                regardless of how much room the flexible stage gives them. */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'radial-gradient(60% 55% at 50% 40%, var(--stage-glow), transparent 70%)',
              }}
            />
            {items.map((item, i) => {
              const offset = packOffset(i, current, items.length);
              const active = offset === 0;
              const visible = Math.abs(offset) <= 1;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={
                    active
                      ? `${item.name}, ${item.meta}. Tap to open.`
                      : `${item.name}, ${item.meta}`
                  }
                  data-pack-index={i}
                  // The first-visit guide points at the pack to tap.
                  data-guide-target={active && item.id === 'free' ? 'open-pack' : undefined}
                  aria-hidden={!visible || undefined}
                  tabIndex={active ? 0 : -1}
                  onClick={() => {
                    if (Date.now() < suppressClickUntil.current) return;
                    const handled = onCoverTap?.(item) ?? false;
                    if (!active) onIndex(i);
                    else if (!handled) onOpen?.();
                  }}
                  onKeyDown={(event) => {
                    // Enter still held from the last card must not open another pack.
                    if (event.repeat && event.key === 'Enter') event.preventDefault();
                    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                      event.preventDefault();
                      if (items.length < 2) return;
                      const next =
                        (current + (event.key === 'ArrowLeft' ? -1 : 1) + items.length) %
                        items.length;
                      onIndex(next);
                      window.requestAnimationFrame(() =>
                        stageRef.current
                          ?.querySelector<HTMLButtonElement>(`[data-pack-index="${next}"]`)
                          ?.focus(),
                      );
                    }
                  }}
                  style={{
                    ['--arrive-from' as string]: offset < 0 ? '-90%' : '90%',
                    transform: `translateX(calc(-50% + ${offset * 70}%)) translateY(${active ? 0 : 18}px) scale(${active ? 1 : 0.8}) rotate(${active ? 0 : offset < 0 ? -3 : 3}deg)`,
                  }}
                  className={cn(
                    // A ring around the button would cut through the captions: its name shows the focus.
                    'group/pack absolute left-1/2 top-4 flex h-[calc(100%-2rem)] w-[42%] max-w-44 flex-col items-center justify-center rounded-xl text-center transition-[transform,opacity,filter] duration-500 ease-[cubic-bezier(.22,1,.36,1)] focus-visible:!outline-none focus-visible:!ring-0 tall:max-w-60 short:!top-1 short:!h-[calc(100%-.75rem)] short:max-w-28 sm:top-6 sm:h-[calc(100%-3rem)]',
                    active
                      ? 'z-20 opacity-100'
                      : visible
                        ? 'saturate-75 z-10 opacity-60 hover:opacity-90'
                        : 'pointer-events-none opacity-0',
                    arriving && visible && !active && 'motion-safe:animate-pack-arrive',
                  )}
                >
                  <PackCover item={item} live={visible} />
                  {/* Only the centered pack shows its caption. The side packs sit
                      under it and are narrower, so their captions ran into the
                      centered one on phones; their covers already print their
                      names. `invisible` keeps every cover at the same height. */}
                  <span
                    className={cn(
                      '-mx-10 mt-2 block truncate text-xs font-bold text-ink decoration-2 underline-offset-2 group-focus-visible/pack:text-ink-accent group-focus-visible/pack:underline sm:text-sm',
                      !active && 'invisible',
                    )}
                  >
                    {item.name}
                  </span>
                  <span
                    className={cn(
                      // Wider than the pack when it has to be: the price is never cut.
                      '-mx-10 mt-0.5 block font-mono text-[11px] uppercase tabular-nums leading-[13.5px] text-ink-muted sm:leading-[15px]',
                      !active && 'invisible',
                    )}
                  >
                    {item.sale ? (
                      // The first pack of a theme is half price: say so before it is opened.
                      <>
                        {item.cardCount} cards · <s>{formatNumber(item.sale.from)}</s>{' '}
                        <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                          {formatWikicoins(item.sale.to)}
                        </span>
                      </>
                    ) : (
                      item.meta
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          {items.length > 1 ? (
            <>
              <button
                type="button"
                onClick={() => step(-1)}
                aria-label="Previous pack"
                // Halfway between the track's edge and the neighboring cover's
                // near edge, not flush against the edge. The neighbor's near
                // edge sits at ~(track width)/4 - 126px from this edge (derived
                // from the cards' own offset/scale transform below), so half of
                // that gap is (track width)/4 - 126px minus half this button's
                // width; clamped at 0 so it never drifts past the edge on a
                // narrow track.
                className="absolute left-[max(0px,calc(25%-126px))] top-[42%] z-30 rounded-full border border-[var(--border2)] bg-[var(--surface)] p-2 text-ink-secondary backdrop-blur transition-colors [box-shadow:var(--shadow-btn)] hover:text-ink tall:left-[max(0px,calc(25%-160px))] sm:p-3"
              >
                <ChevronLeft className="h-5 w-5" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => step(1)}
                aria-label="Next pack"
                className="absolute right-[max(0px,calc(25%-126px))] top-[42%] z-30 rounded-full border border-[var(--border2)] bg-[var(--surface)] p-2 text-ink-secondary backdrop-blur transition-colors [box-shadow:var(--shadow-btn)] hover:text-ink tall:right-[max(0px,calc(25%-160px))] sm:p-3"
              >
                <ChevronRight className="h-5 w-5" aria-hidden />
              </button>
            </>
          ) : null}
          <p
            className="sr-only"
            aria-live="polite"
            aria-label={`Pack ${current + 1} of ${items.length}`}
          >
            Pack {current + 1} of {items.length}
          </p>
        </>
      )}
    </div>
  );
}

/** What every carousel entry may carry for its cover (see `CarouselItem`). */
interface CoverArt {
  art?: PackArt;
  cardCount?: number;
}

export type PackShowcaseSelection =
  | ({ kind: 'free'; id: string; name: string; meta: string } & CoverArt)
  | ({
      kind: 'themed';
      id: string;
      name: string;
      meta: string;
      sale?: { from: number; to: number };
      coverLabel?: string;
      theme: ThemedPack;
    } & CoverArt)
  | ({
      kind: 'monthly';
      id: string;
      name: string;
      meta: string;
      month: string;
      /** The edition the player picked under the cover (the newest by default). */
      edition: MonthlyEdition;
      /** Every edition on sale, newest first; they share one carousel slot. */
      editions: readonly MonthlyEdition[];
    } & CoverArt)
  | ({ kind: 'pro'; id: string; name: string; meta: string } & CoverArt);

type ConfirmablePack = Extract<PackShowcaseSelection, { kind: 'themed' | 'monthly' }>;

function packPrice(selection: ConfirmablePack): number {
  return selection.kind === 'themed' ? selection.theme.cost : MONTHLY_PACK_COST;
}

/** The theme at the price this player pays: half for their first pack of it. */
function withPlayerPrice(
  theme: ThemedPack,
  progress: readonly RotationProgress[] | null,
): ThemedPack {
  const entry = progress?.find(({ slug }) => slug === theme.slug);
  if (!entry) return theme;
  // The server's usual price, not the page's: on Monday the featured theme changes.
  const fullCost = entry.fullPrice ?? theme.cost;
  if (entry.price >= fullCost) return { ...theme, cost: entry.price };
  return { ...theme, cost: entry.price, fullCost };
}

/**
 * Carousel order, starting on the Standard Booster: the themed packs (this
 * week's featured one first), then one cover for the monthly editions, then
 * PRO. The strip is circular, so PRO also sits just left of Standard.
 */
export function buildPackShowcaseSelections(
  themes: readonly ThemedPack[],
  monthlyEditions: readonly MonthlyEdition[] = [],
  monthlyPick: string | null = null,
  progress: readonly RotationProgress[] | null = null,
): PackShowcaseSelection[] {
  const ordered = [...themes]
    .sort((left, right) => Number(right.featured === true) - Number(left.featured === true))
    .map((theme) => withPlayerPrice(theme, progress));
  const edition =
    monthlyEditions.find((entry) => entry.month === monthlyPick) ?? monthlyEditions[0];
  return [
    {
      kind: 'free',
      id: 'free',
      name: 'Standard Booster',
      meta: '5 cards',
      art: STANDARD_PACK_ART,
      cardCount: 5,
    },
    ...ordered.map((theme) => ({
      kind: 'themed' as const,
      id: `theme:${theme.slug}`,
      name: theme.name,
      meta: `${theme.cardCount} cards · ${formatWikicoins(theme.cost)}`,
      ...(theme.fullCost ? { sale: { from: theme.fullCost, to: theme.cost } } : {}),
      ...(theme.featured ? { coverLabel: 'FEATURED THIS WEEK' } : {}),
      art: themedPackArt(theme.slug, theme.featured === true) ?? undefined,
      cardCount: theme.cardCount,
      theme,
    })),
    ...(edition
      ? [
          {
            kind: 'monthly' as const,
            id: 'monthly',
            name: `${edition.name} Booster`,
            meta: `${MONTHLY_PACK_CARD_COUNT} cards · ${formatWikicoins(MONTHLY_PACK_COST)}`,
            month: edition.month,
            art: monthlyPackArt(edition.month) ?? undefined,
            cardCount: MONTHLY_PACK_CARD_COUNT,
            edition,
            editions: monthlyEditions,
          },
        ]
      : []),
    {
      kind: 'pro',
      id: 'pro',
      name: 'WikiDecks PRO',
      meta: 'Daily 15-card pack',
      art: PRO_PACK_ART,
      cardCount: 15,
    },
  ];
}

/** When to look for a pack that was on its way at the reload: a monthly one can take 15 seconds. */
const INTERRUPTED_PACK_CHECKS_MS = [2_500, 7_000, 14_000, 25_000, 45_000];

/** When to read the player again after a paid recharge. */
const RECHARGE_CHECKS_MS = [2_000, 6_000, 15_000];

/**
 * Central stage for the pack page: a three-pack cover carousel centers
 * the active pack, with its neighbors faded behind it, over the selected
 * booster panel.
 */
export function PackShowcase(prepared: {
  /** The UTC day the page was prepared for; today's when left out. */
  day?: string;
  themes: readonly ThemedPack[];
  monthlyEditions?: readonly MonthlyEdition[];
}) {
  // The themes, their prices and the monthly editions change at midnight UTC.
  const [renewed, setRenewed] = useState<PackShop | null>(null);
  const { themes, monthlyEditions = [] } = renewed ?? prepared;
  const {
    coins,
    isPro,
    proPackCredits = 0,
    isLoading: playerLoading,
    refresh: refreshPlayer,
  } = usePlayer();
  /** A pack is on its way, on screen, or being confirmed. */
  const stageBusy = useRef(false);
  const openingsStarted = useRef(0);
  const refreshPlayerRef = useRef(refreshPlayer);
  refreshPlayerRef.current = refreshPlayer;
  const { status: sessionStatus, data: session } = useSession();
  const userId = session?.user?.id;
  const { notify } = useToast();
  const [resumed, setResumed] = useState<{ userId: string; opening: PackOpening } | null>(null);
  useEffect(() => {
    const pending = readPendingPackOpening(userId);
    setResumed(userId && pending ? { userId, opening: pending.opening } : null);
  }, [userId]);
  // Reloaded while a pack was on its way: if it was opened, say where its cards are.
  useEffect(() => {
    if (!userId) return;
    const sentAt = takeInterruptedPackRequest();
    if (!sentAt || readPendingPackOpening(userId)) return;
    let found = false;
    const openingsBefore = openingsStarted.current;
    const look = async () => {
      // Another pack was opened since: its cards would be taken for the lost one's.
      if (found || openingsStarted.current !== openingsBefore) return;
      const { cards } = await getCollection({ sort: 'date-added', limit: 1 });
      // A few seconds of slack, since the two clocks can differ.
      if (
        found ||
        openingsStarted.current !== openingsBefore ||
        !cards[0] ||
        !(Date.parse(cards[0].acquiredAt ?? '') >= sentAt - 10_000)
      )
        return;
      found = true;
      notify('Your last pack was opened. Its cards are in your collection.', 'info');
      void refreshPlayerRef.current();
    };
    const timers = INTERRUPTED_PACK_CHECKS_MS.map((delay) =>
      setTimeout(() => void look().catch(() => undefined), delay),
    );
    return () => timers.forEach(clearTimeout);
  }, [userId, notify]);
  // Back from paying for a recharge: its PRO pack can land a few seconds after the page.
  useEffect(() => {
    if (!userId || !new URLSearchParams(window.location.search).has('recharged')) return;
    const timers = RECHARGE_CHECKS_MS.map((delay) =>
      setTimeout(() => void refreshPlayerRef.current(), delay),
    );
    return () => timers.forEach(clearTimeout);
  }, [userId]);
  const shopDay = useRef(prepared.day ?? utcDay(new Date(serverNow())));
  const renewShop = useCallback(async (refused = false) => {
    const now = new Date(serverNow());
    if (shopDay.current === utcDay(now)) return;
    // Not under a pack being opened: its panel goes away with its theme.
    if (stageBusy.current && !refused) return;
    shopDay.current = utcDay(now);
    setRenewed(packShop(now));
    setProgressVersion((version) => version + 1);
  }, []);
  useVisiblePolling(renewShop, 30_000);
  const router = useRouter();
  // The server refused a pack that left the shop, or whose price changed in a new version.
  const readShopAgain = useCallback(() => {
    void renewShop(true);
    router.refresh();
  }, [renewShop, router]);
  // Decode the rip sounds while the player picks a pack, and resume audio on
  // their tap on the pack, so the rip plays the instant the pack tears.
  // On a slow phone the 3D pack comes first: nobody can tear it before it is drawn.
  useEffect(() => warmPackRipSounds(loadPackEngine()), []);
  const [monthlyPick, setMonthlyPick] = useState<string | null>(null);
  // The player's progress on each theme (cards owned, Super Rare countdown,
  // their price), refetched after each themed opening since all of it moves.
  const [progress, setProgress] = useState<RotationProgress[] | null>(null);
  const [progressVersion, setProgressVersion] = useState(0);
  useEffect(() => {
    if (!userId || themes.length === 0) {
      setProgress(null);
      return;
    }
    let cancelled = false;
    fetchRotationProgress()
      .then((info) => {
        if (!cancelled) setProgress(info.themes);
      })
      .catch(() => {
        // The shop still works at the usual prices without it.
      })
      // An answer has told the time by now, so a device with a wrong date is not believed.
      .then(() => renewShop());
    return () => {
      cancelled = true;
    };
  }, [userId, themes.length, progressVersion, renewShop]);
  const { shelf, onPacksToUnlock, announced } = usePackShelf(userId);
  // A new player's recharge comes with a PRO pack: they must see it to open it.
  useEffect(() => {
    if (proPackCredits > 0) onPacksToUnlock(0);
  }, [proPackCredits, onPacksToUnlock]);
  const unlocked = shelf.kind === 'unlocked';
  const allSelections = buildPackShowcaseSelections(themes, monthlyEditions, monthlyPick, progress);
  // A new player starts with the Standard Booster alone (see `lib/pack-unlock.ts`).
  const selections = unlocked || shelf.kind === 'open' ? allSelections : allSelections.slice(0, 1);
  const defaultIndex = Math.max(
    0,
    selections.findIndex((entry) => entry.id === 'free'),
  );
  const [index, setIndex] = useState(defaultIndex);
  const [isOpening, setIsOpening] = useState(false);
  // "New packs unlocked" stays until the player moves on to a pack.
  const [movedOn, setMovedOn] = useState(false);
  const celebrating = unlocked && !movedOn && !isOpening && !resumed;
  useEffect(() => {
    if (celebrating) announced();
  }, [celebrating, announced]);
  const [packOnItsWay, setPackOnItsWay] = useState(false);
  const [openRequest, setOpenRequest] = useState(0);
  const [confirmingPack, setConfirmingPack] = useState<ConfirmablePack | null>(null);
  const [showingPro, setShowingPro] = useState(false);
  // Players without PRO who tap the PRO pack see what PRO gives instead of
  // an Open button that could never work for them, unless a recharge left them one.
  const onCoverTap = (item: CarouselItem) => {
    if (item.id !== 'pro' || playerLoading || isPro || proPackCredits > 0) return false;
    setShowingPro(true);
    return true;
  };
  const current = selections[index % selections.length]!;
  const selectPack = (nextIndex: number) => {
    // The panel that asked for the pack is the one that shows it.
    if (packOnItsWay) return;
    if (unlocked) setMovedOn(true);
    setIsOpening(false);
    setIndex(nextIndex);
  };
  stageBusy.current = isOpening || packOnItsWay || confirmingPack !== null;
  const requestOpen = (selection: PackShowcaseSelection) => {
    openingsStarted.current += 1;
    if (unlocked) setMovedOn(true);
    if (selection.kind === 'themed' || selection.kind === 'monthly') {
      setConfirmingPack(selection);
      return;
    }
    setOpenRequest((request) => request + 1);
  };
  const confirmOpen = () => {
    if (!confirmingPack) return;
    setConfirmingPack(null);
    setOpenRequest((request) => request + 1);
  };
  const price = confirmingPack ? packPrice(confirmingPack) : 0;
  const canAfford = coins !== null && coins >= price;

  if (resumed && resumed.userId === userId) {
    return (
      <TurnstileChallengeProvider>
        <BoosterReveal opening={resumed.opening} onDone={() => setResumed(null)} />
      </TurnstileChallengeProvider>
    );
  }

  return (
    <div
      // The page keeps room for the line under the pack, also while a pack is open.
      data-pack-line={shelf.kind === 'locked' || unlocked ? '' : undefined}
      // No other prompt may open over the moment.
      data-packs-unlocked={celebrating ? '' : undefined}
      className={cn('flex min-h-0 flex-1 flex-col', isOpening ? '' : 'gap-2')}
    >
      <p role="status" className="sr-only">
        {celebrating ? 'New packs unlocked' : ''}
      </p>
      {/* The page's "How does it work?" window tells about the centered pack; a
          themed pack's panel fills it itself, since it owns the theme's cards. */}
      {isOpening ? null : current.kind === 'free' ? (
        <StandardPackHelp />
      ) : current.kind === 'monthly' ? (
        <MonthlyPackHelp edition={current.edition} />
      ) : current.kind === 'pro' ? (
        <ProPackHelp />
      ) : null}
      {isOpening ? null : (
        <PackCarousel
          items={selections}
          index={index}
          onIndex={selectPack}
          onOpen={() => requestOpen(current)}
          onCoverTap={onCoverTap}
          arriving={celebrating}
        />
      )}
      {isOpening ? null : celebrating ? (
        <p
          aria-hidden
          // Just after the packs have started to move.
          style={{ animationDelay: '600ms' }}
          className={cn(
            PACK_LINE_HEIGHT,
            'pointer-events-none relative z-10 flex items-center justify-center gap-1.5 text-sm font-bold text-ink-accent motion-safe:animate-rise-in',
          )}
        >
          <Sparkles className="h-4 w-4" />
          New packs unlocked
        </p>
      ) : shelf.kind === 'locked' ? (
        <p
          className={cn(
            PACK_LINE_HEIGHT,
            'pointer-events-none relative z-10 text-center text-xs leading-5 text-ink-muted',
          )}
        >
          {packUnlockHint(shelf.left)}
        </p>
      ) : null}

      {/* ------------------------------------------------------ Central stage */}
      <section
        aria-label={`${current.name} stage`}
        className={cn('relative min-h-0', isOpening ? 'flex-1' : 'shrink-0')}
      >
        <TurnstileChallengeProvider>
          {current.kind === 'free' ? (
            <StandardBoostersPanel
              key="free"
              onOpeningChange={setIsOpening}
              onBusyChange={setPackOnItsWay}
              onPacksToUnlock={onPacksToUnlock}
              openRequest={openRequest}
            />
          ) : current.kind === 'themed' ? (
            <ThemedPacksPanel
              key={current.id}
              themes={[current.theme]}
              progress={progress}
              onOpened={() => setProgressVersion((version) => version + 1)}
              onOutdated={readShopAgain}
              onOpeningChange={setIsOpening}
              openRequest={openRequest}
            />
          ) : current.kind === 'monthly' ? (
            <div className="space-y-2">
              {current.editions.length > 1 && !isOpening ? (
                <div
                  role="radiogroup"
                  aria-label="Monthly edition"
                  onKeyDown={moveWithArrows}
                  className="mx-auto flex w-fit gap-1 rounded-full border border-[var(--border)] bg-[var(--well)] p-1"
                >
                  {current.editions.map((edition) => {
                    const picked = edition.month === current.edition.month;
                    return (
                      <button
                        key={edition.month}
                        type="button"
                        role="radio"
                        aria-checked={picked}
                        onClick={() => setMonthlyPick(edition.month)}
                        className={cn(
                          'rounded-full px-3 py-1 text-xs font-semibold transition-colors',
                          picked
                            ? 'bg-[var(--surface)] text-ink shadow-sm'
                            : 'text-ink-muted hover:text-ink-secondary',
                        )}
                      >
                        {edition.name.split(' ')[0]}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              <MonthlyPackPanel
                key={current.edition.month}
                edition={current.edition}
                onOutdated={readShopAgain}
                onOpeningChange={setIsOpening}
                openRequest={openRequest}
              />
            </div>
          ) : (
            <ProDailyPackPanel
              variant="stage"
              onOpeningChange={setIsOpening}
              onBusyChange={setPackOnItsWay}
              openRequest={openRequest}
            />
          )}
        </TurnstileChallengeProvider>
      </section>
      {showingPro ? (
        <ProMembershipDialog
          signedOut={sessionStatus === 'unauthenticated'}
          onClose={() => setShowingPro(false)}
        />
      ) : null}
      {confirmingPack ? (
        <ModalShell title="Confirm pack purchase" onClose={() => setConfirmingPack(null)}>
          <div>
            <p className="text-sm text-ink-secondary">
              Open <span className="font-semibold text-ink">{confirmingPack.name}</span> for{' '}
              {confirmingPack.kind === 'themed' && confirmingPack.theme.fullCost ? (
                <>
                  <s className="text-ink-muted">
                    {formatWikicoins(confirmingPack.theme.fullCost)}
                  </s>{' '}
                </>
              ) : null}
              <span className="font-semibold text-amber-700 dark:text-amber-300">
                {formatWikicoins(price)}
              </span>
              ?
            </p>
            {confirmingPack.kind === 'themed' && confirmingPack.theme.fullCost ? (
              <p className="mt-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                Your first {confirmingPack.name} pack is half price.
              </p>
            ) : null}
            {sessionStatus === 'unauthenticated' ? null : (
              <p className="mt-2 text-xs text-ink-muted">
                Your balance: {coins === null ? 'checking…' : formatWikicoins(coins)}
              </p>
            )}
            {coins !== null && !canAfford ? (
              <p role="alert" className="mt-3 text-sm text-amber-700 dark:text-amber-300">
                You need {formatWikicoins(price - coins)} more to open this pack.
              </p>
            ) : null}
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" onClick={() => setConfirmingPack(null)} className="btn-ghost">
                Cancel
              </button>
              {sessionStatus === 'unauthenticated' ? (
                <Link href="/login?callbackUrl=/pack" className="btn-primary">
                  Sign in to open
                </Link>
              ) : coins !== null && !canAfford ? (
                <NeedCoinsLink asButton />
              ) : (
                <button
                  type="button"
                  onClick={confirmOpen}
                  disabled={!canAfford || coins === null || sessionStatus === 'loading'}
                  className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Open for {formatWikicoins(price)}
                </button>
              )}
            </div>
          </div>
        </ModalShell>
      ) : null}
    </div>
  );
}

/**
 * The PRO window, shown when a player without PRO taps the PRO pack: what
 * PRO gives and its monthly price, with the same subscribe button as the
 * rest of the site (it reads "Coming soon" while sales are paused).
 */
function ProMembershipDialog({ signedOut, onClose }: { signedOut: boolean; onClose: () => void }) {
  useBackToClose(true, onClose);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="WikiDecks PRO"
        className="relative max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl shadow-2xl"
      >
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 z-10 rounded-full p-1.5 text-ink-muted transition-colors hover:bg-black/10 hover:text-ink dark:hover:bg-white/10"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
        <ProCard />
        {signedOut ? (
          <p className="mt-3 text-center text-sm text-white">
            <Link href="/login?callbackUrl=/pack" className="font-semibold underline">
              Sign in
            </Link>{' '}
            to get PRO.
          </p>
        ) : null}
      </div>
    </div>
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
          <p className="text-base font-bold text-ink md:text-lg">{title}</p>
          {subtitle ? (
            <p className="font-mono text-[11px] uppercase tabular-nums text-ink-muted md:text-xs">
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
            <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-widest text-ink-muted">
              5 cards
            </p>
          </div>
          <div className="h-3 bg-[repeating-linear-gradient(-45deg,#cbd5e1_0_6px,#94a3b8_6px_12px)]" />
        </div>
      </div>
    </div>
  );
}
