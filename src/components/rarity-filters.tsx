'use client';

import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { RARITY_CHIP, RARITY_TEXT } from '@/lib/rarity-styles';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';

/** The collection's full-name, colored filter chips, shared by every card browser. */
export function RarityFilterChip({
  active,
  label,
  tier,
  onClick,
}: {
  active: boolean;
  label: string;
  tier?: RarityTier;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
        active
          ? 'bg-white/10 text-white ring-slate-400'
          : 'bg-surface-raised/60 ring-surface-border hover:text-slate-200',
        !active && tier ? RARITY_CHIP[tier] : undefined,
        !active && tier ? RARITY_TEXT[tier] : undefined,
      )}
    >
      {label}
    </button>
  );
}

export function RarityFilters({
  selected,
  onToggle,
  onClear,
  label = 'Rarity filter',
  counts,
}: {
  selected: ReadonlySet<RarityTier>;
  onToggle: (tier: RarityTier) => void;
  onClear: () => void;
  label?: string;
  counts?: Partial<Record<RarityTier, number>>;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
      <RarityFilterChip active={selected.size === 0} label="All" onClick={onClear} />
      {RARITY_TIERS.map((tier) => (
        <RarityFilterChip
          key={tier}
          active={selected.has(tier)}
          label={
            counts
              ? `${RARITY_LABELS[tier]} (${formatNumber(counts[tier] ?? 0)})`
              : RARITY_LABELS[tier]
          }
          tier={tier}
          onClick={() => onToggle(tier)}
        />
      ))}
    </div>
  );
}
