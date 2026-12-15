/**
 * components/house-badge.tsx
 * ---------------------------------------------------------------------------
 * The "Run by the game" label for game-run accounts and the starter guild.
 */

import { HOUSE_LABEL } from '@/lib/house';

export function HouseBadge({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-200 ${className}`}
      title="A game-run account, not a player"
    >
      {HOUSE_LABEL}
    </span>
  );
}
