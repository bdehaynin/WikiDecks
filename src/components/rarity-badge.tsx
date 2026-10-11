import { RARITY_FLAVOR, RARITY_LABELS, type RarityTier } from '@/lib/scoring';
import { RARITY_CHIP, RARITY_TEXT } from '@/lib/rarity-styles';
import { cn } from '@/lib/cn';

interface RarityBadgeProps {
  rarity: RarityTier;
  className?: string;
  /** Expand the code (e.g. "L" -> flavor text) as a tooltip. */
  explain?: boolean;
}

/**
 * The rarity pill shown on every card and in the collection filter.
 *
 * Explanations render as a native `title` rather than cluttering the pill.
 */
export function RarityBadge({ rarity, className, explain = false }: RarityBadgeProps) {
  const flavor = RARITY_FLAVOR[rarity];
  const label = RARITY_LABELS[rarity];

  return (
    <span
      title={explain && flavor ? `${label} - ${flavor}` : undefined}
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider',
        RARITY_CHIP[rarity],
        className,
      )}
    >
      {label}
    </span>
  );
}

/** Bare rarity name in the rarity's own colour, for headings and lists. */
export function RarityLabel({ rarity, className }: { rarity: RarityTier; className?: string }) {
  return (
    <span className={cn('font-semibold', RARITY_TEXT[rarity], className)}>
      {RARITY_LABELS[rarity]}
    </span>
  );
}
