'use client';

/**
 * components/pack-carousel.tsx
 * ---------------------------------------------------------------------------
 * The minimalist pack stage: one booster at a time under a central
 * illustration, cycled with left/right arrows.
 *
 * `PackCarousel` is the pure selection strip (order, wrap-around,
 * `aria-current`) - the contract the tests pin. `PackShowcase` composes it
 * with the central artwork and the existing open panels (free, paid,
 * themed, PRO), so all purchase/reveal logic stays where it was: only the
 * selection chrome is new. Panels key by item id so switching boosters
 * resets their reveal state instead of showing a stale opening.
 */

import Link from 'next/link';
import { useState } from 'react';
import { ChevronLeft, ChevronRight, Crown } from 'lucide-react';

import type { PackDefinition } from '@/lib/packs';
import type { ThemedPack } from '@/lib/packs/themed';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { StandardBoostersPanel } from './standard-boosters-panel';
import { PackPurchasePanel } from './pack-purchase-panel';
import { ThemedPacksPanel } from './themed-packs-panel';

export interface CarouselItem {
  id: string;
  name: string;
  meta: string;
}

/**
 * Selection strip: arrows cycle with wrap-around, chips jump directly.
 * Controlled (index lives with the caller) so the order/wrap contract is
 * testable without mounting any purchase logic.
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
  if (items.length === 0) return null;
  const current = index % items.length;

  function step(delta: 1 | -1) {
    onIndex((current + delta + items.length) % items.length);
  }

  return (
    <div className="flex items-center gap-2" role="group" aria-label="Choose a booster">
      <button
        type="button"
        onClick={() => step(-1)}
        aria-label="Previous booster"
        className="shrink-0 rounded-xl border border-surface-border bg-surface-raised/60 p-2.5 text-slate-300 transition-colors hover:border-slate-500 hover:text-white"
      >
        <ChevronLeft className="h-5 w-5" aria-hidden />
      </button>
      <div
        className="grid min-w-0 flex-1 grid-cols-2 gap-2 sm:grid-cols-5"
        role="radiogroup"
        aria-label="Boosters"
      >
        {items.map((item, i) => {
          const active = i === current;
          return (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onIndex(i)}
              className={cn(
                'min-w-0 rounded-xl border px-3 py-2 text-left transition-colors',
                active
                  ? 'border-white/25 bg-white/10 ring-1 ring-white/20'
                  : 'border-surface-border bg-surface-raised/60 hover:border-slate-500',
              )}
            >
              <span
                className={cn(
                  'block truncate text-sm font-semibold',
                  active ? 'text-white' : 'text-slate-300',
                )}
              >
                {item.name}
              </span>
              <span className="block truncate font-mono text-[11px] tabular-nums text-slate-500">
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
        className="shrink-0 rounded-xl border border-surface-border bg-surface-raised/60 p-2.5 text-slate-300 transition-colors hover:border-slate-500 hover:text-white"
      >
        <ChevronRight className="h-5 w-5" aria-hidden />
      </button>
      <span
        className="hidden shrink-0 font-mono text-xs tabular-nums text-slate-500 sm:block"
        aria-label={`Booster ${current + 1} of ${items.length}`}
      >
        {current + 1} / {items.length}
      </span>
    </div>
  );
}

type StageSelection =
  | { kind: 'free'; id: string; name: string; meta: string }
  | { kind: 'paid'; id: string; name: string; meta: string; pack: PackDefinition }
  | { kind: 'themed'; id: string; name: string; meta: string; theme: ThemedPack }
  | { kind: 'pro'; id: string; name: string; meta: string };

/**
 * Central stage for the pack page: the carousel on top, one glowing
 * illustration in the middle, and the selected booster panel below.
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
      meta: `${pack.cardCount} cards · ${formatNumber(pack.cost)} coins`,
      pack,
    })),
    ...themes.map((theme) => ({
      kind: 'themed' as const,
      id: `theme:${theme.slug}`,
      name: theme.name,
      meta: `${theme.cardCount} cards · ${formatNumber(theme.cost)} coins`,
      theme,
    })),
    ...(themes.some((theme) => theme.slug === featured.slug)
      ? []
      : [
          {
            kind: 'themed' as const,
            id: `theme:${featured.slug}`,
            name: `${featured.name} (Spotlight)`,
            meta: `${featured.cardCount} cards · ${formatNumber(featured.cost)} coins`,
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
  const current = selections[index % selections.length]!;

  return (
    <div className="space-y-6">
      <PackCarousel items={selections} index={index} onIndex={setIndex} />

      {/* ------------------------------------------------------ Central stage */}
      <section aria-label={`${current.name} stage`} className="space-y-4">
        {current.kind === 'free' ? (
          <PackStageArt title={current.name} hideCaption />
        ) : (
          <PackStageArt title={current.name} subtitle={current.meta} />
        )}
        {current.kind === 'free' ? (
          <StandardBoostersPanel key="free" />
        ) : current.kind === 'paid' ? (
          <PackPurchasePanel key={current.id} pack={current.pack} />
        ) : current.kind === 'themed' ? (
          <ThemedPacksPanel key={current.id} themes={[current.theme]} />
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
  );
}

/**
 * Central pack illustration with the glow, pure CSS. The title/subtitle
 * slot swaps per carousel item so future pack art drops into one place.
 * The standard booster hides its caption: the carousel chip already names
 * it, so the stage stays a clean illustration, action, counter stack.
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
    <div className="flex flex-col items-center gap-3 text-center">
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
      {hideCaption ? null : (
        <div>
          <p className="text-lg font-bold text-white">{title}</p>
          {subtitle ? (
            <p className="font-mono text-xs tabular-nums text-slate-400">{subtitle}</p>
          ) : null}
        </div>
      )}
    </div>
  );
}
