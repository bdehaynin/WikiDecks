'use client';

import { RARITY_CODES, RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { RARITY_CHIP, RARITY_TEXT } from '@/lib/rarity-styles';
import { cn } from '@/lib/cn';

/** The collection's full-name, colored filter chips, shared by every card browser. */
export function RarityFilterChip({
  active,
  label,
  tier,
  shortLabel,
  onClick,
}: {
  active: boolean;
  label: string;
  tier?: RarityTier;
  /** Text drawn on phones instead of `label`; the full name is still read aloud. */
  shortLabel?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={shortLabel ? label : undefined}
      className={cn(
        'inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
        shortLabel && 'max-sm:min-h-9 max-sm:justify-center max-sm:px-0 max-sm:text-sm',
        active
          ? 'bg-white/10 text-ink ring-slate-400'
          : 'bg-surface-raised/60 ring-surface-border hover:text-ink-body',
        !active && tier ? RARITY_CHIP[tier] : undefined,
        !active && tier ? RARITY_TEXT[tier] : undefined,
      )}
    >
      {shortLabel ? (
        <>
          <span className="sm:hidden">{shortLabel}</span>
          <span className="max-sm:hidden">{label}</span>
        </>
      ) : (
        label
      )}
    </button>
  );
}

export function RarityFilters({
  selected,
  onToggle,
  onClear,
  tiers = RARITY_TIERS,
  label = 'Rarity filter',
  shortOnPhones = false,
  className = shortOnPhones
    ? 'grid w-full auto-cols-fr grid-flow-col gap-1.5 sm:flex sm:w-auto sm:flex-wrap sm:gap-2'
    : 'flex flex-wrap gap-2',
}: {
  selected: ReadonlySet<RarityTier>;
  onToggle: (tier: RarityTier) => void;
  onClear: () => void;
  /** Tiers offered, when a screen takes only some of them. */
  tiers?: readonly RarityTier[];
  label?: string;
  /** One even row of codes (C, U, R, SR, UR, L) on phones, so every tier is visible. */
  shortOnPhones?: boolean;
  className?: string;
}) {
  return (
    <div className={className} role="group" aria-label={label}>
      <RarityFilterChip
        active={selected.size === 0}
        label="All"
        shortLabel={shortOnPhones ? 'All' : undefined}
        onClick={onClear}
      />
      {tiers.map((tier) => (
        <RarityFilterChip
          key={tier}
          active={selected.has(tier)}
          label={RARITY_LABELS[tier]}
          shortLabel={shortOnPhones ? RARITY_CODES[tier] : undefined}
          tier={tier}
          onClick={() => onToggle(tier)}
        />
      ))}
    </div>
  );
}
