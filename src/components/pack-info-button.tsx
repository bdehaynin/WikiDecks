'use client';

/**
 * components/pack-info-button.tsx
 * ---------------------------------------------------------------------------
 * The small "?" bubble under the centered pack. The stage under the packs
 * stays light: what a pack holds (its top pulls, the album, the guarantee,
 * the real odds) opens in a window from this bubble instead of sitting under
 * the pack. A dot on the bubble says something inside needs the player, like
 * an album reward to claim.
 */

import { useState, type ReactNode } from 'react';

import { RARITY_COLORS } from '@/lib/rarity-styles';
import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { cn } from '@/lib/cn';

import { ModalShell } from './modal-shell';

export function PackInfoButton({
  packName,
  attention = false,
  children,
}: {
  /** Names the window and the button for screen readers. */
  packName: string;
  /** Shows a dot on the bubble (a reward is waiting inside). */
  attention?: boolean;
  /** The window's content, built only while it is open. */
  children: () => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`What's in ${packName}${attention ? ', a reward is ready' : ''}`}
        aria-haspopup="dialog"
        className="relative inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border2)] bg-[var(--surface)] text-sm font-bold leading-none text-ink-secondary shadow-[var(--shadow-btn)] transition-colors hover:text-ink"
      >
        ?
        {attention ? (
          <span
            aria-hidden
            className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-[var(--stage-bg)]"
          />
        ) : null}
      </button>
      {open ? (
        <ModalShell
          title={packName}
          onClose={() => setOpen(false)}
          wide
          inContent
          className="text-left"
        >
          {children()}
          <button type="button" onClick={() => setOpen(false)} className="btn-ghost w-full">
            Got it!
          </button>
        </ModalShell>
      ) : null}
    </>
  );
}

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
