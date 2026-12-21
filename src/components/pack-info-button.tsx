'use client';

/**
 * components/pack-info-button.tsx
 * ---------------------------------------------------------------------------
 * Building blocks for the "this pack" part of the "How does it work?" window
 * (see `pack-help-context.tsx`): a titled section, and the chance of each
 * rarity for one card. The stage under the packs stays light; what a pack
 * holds opens from that window instead of sitting under the pack.
 */

import type { ReactNode } from 'react';

import { RARITY_COLORS } from '@/lib/rarity-styles';
import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { cn } from '@/lib/cn';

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
  return `${Math.round(percent)}%`;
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
