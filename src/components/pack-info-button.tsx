'use client';

/**
 * components/pack-info-button.tsx
 * ---------------------------------------------------------------------------
 * Building blocks for the "this pack" part of the "How does it work?" window
 * (see `pack-help-context.tsx`): a titled section, and the chance of each
 * rarity for one card. The stage under the packs stays light; what a pack
 * holds opens from that window instead of sitting under the pack.
 */

import { useState, type ReactNode } from 'react';
import Image from 'next/image';

import { RARITY_COLORS } from '@/lib/rarity-styles';
import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { cn } from '@/lib/cn';
import { blockTouchMenu } from '@/lib/touch-menu';

/** A titled block inside the pack window. */
export function PackInfoSection({
  title,
  icon,
  children,
  className,
}: {
  title: string;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={cn('space-y-2', className)}>
      <h3 className="flex items-center gap-1.5 text-sm font-bold text-ink">
        {icon}
        {title}
      </h3>
      {children}
    </section>
  );
}

function formatRate(percent: number): string {
  if (percent <= 0) return '0%';
  if (percent < 0.1) return `${percent.toFixed(2)}%`;
  if (percent < 10) return `${percent.toFixed(1)}%`;
  // One decimal, so the six chances add up to 100.
  return `${Number(percent.toFixed(1))}%`;
}

/** The chance of each rarity for one card, as percentages, in two columns. */
export function RarityRates({ rates }: { rates: Record<RarityTier, number> }) {
  return (
    <ul className="grid grid-flow-col grid-rows-3 gap-x-6 gap-y-1 text-sm">
      {RARITY_TIERS.map((tier) => (
        <li key={tier} className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-ink-secondary">
            <span
              aria-hidden
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: RARITY_COLORS[tier].base }}
            />
            {RARITY_LABELS[tier]}
          </span>
          <span className="font-mono tabular-nums text-ink">{formatRate(rates[tier])}</span>
        </li>
      ))}
    </ul>
  );
}

/** Rates in percent from a pack's drop weights. */
export function ratesFromWeights(weights: Record<RarityTier, number>): Record<RarityTier, number> {
  const total = RARITY_TIERS.reduce((sum, tier) => sum + weights[tier], 0);
  return Object.fromEntries(
    RARITY_TIERS.map((tier) => [tier, total > 0 ? (weights[tier] / total) * 100 : 0]),
  ) as Record<RarityTier, number>;
}

/** What a card preview needs: a face picture, a title and a rarity. */
export interface PreviewCard {
  id: string;
  displayTitle: string;
  rarity: RarityTier;
  imageUrl: string | null;
}

function TopPull({ card }: { card: PreviewCard }) {
  const [broken, setBroken] = useState(false);
  const color = RARITY_COLORS[card.rarity].base;
  return (
    <li className="flex min-w-0 flex-col items-center gap-1">
      <div
        onContextMenu={blockTouchMenu}
        className="no-touch-menu relative aspect-[3/4] w-full overflow-hidden rounded-lg bg-[var(--well)] ring-2"
        style={{ ['--tw-ring-color' as string]: color }}
      >
        {card.imageUrl && !broken ? (
          <Image
            src={card.imageUrl}
            alt=""
            fill
            sizes="96px"
            unoptimized
            onError={() => setBroken(true)}
            className="object-cover"
          />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-lg font-black text-ink-muted">
            {card.displayTitle.slice(0, 1)}
          </span>
        )}
        <span
          className="absolute inset-x-0 bottom-0 px-1 py-0.5 text-center text-[9px] font-bold uppercase tracking-wider text-slate-950"
          style={{ backgroundColor: color }}
        >
          {RARITY_LABELS[card.rarity]}
        </span>
      </div>
      <span className="w-full truncate text-center text-[11px] font-medium text-ink-secondary">
        {card.displayTitle}
      </span>
    </li>
  );
}

/** A small grid of a pack's best cards, rarity on each frame. */
export function TopPulls({ cards }: { cards: readonly PreviewCard[] }) {
  return (
    <ul className="grid grid-cols-3 gap-2">
      {cards.map((card) => (
        <TopPull key={card.id} card={card} />
      ))}
    </ul>
  );
}
