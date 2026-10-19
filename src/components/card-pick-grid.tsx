'use client';

/**
 * components/card-pick-grid.tsx
 * ---------------------------------------------------------------------------
 * Shared visual card picker: a scrollable grid of card faces with toggle
 * badges, used by the trade offer editor (multi-pick) and the auction
 * listing modal (single-pick).
 *
 * One component so every place a player picks copies looks and announces
 * identically; selection semantics stay with the caller through `onToggle`
 * (toggle a set, or replace a single pick). Faces arrive ready to render -
 * collection rows already carry the `DisplayCard` shape.
 */

import { Check } from 'lucide-react';

import type { DisplayCard } from '@/lib/card-types';
import { cn } from '@/lib/cn';
import type { CardGridSize } from './card-grid-size';
import { cardContentSize } from './card-grid-size';

import { WikiCard } from './wiki-card';

export interface CardPickEntry {
  userCardId: string;
  displayTitle: string;
  /** `#n` tag when the same card appears more than once in its list. */
  copyTag: string | null;
  face: DisplayCard;
}

export function CardPickGrid({
  entries,
  selected,
  onToggle,
  emptyHint,
  size = 'medium',
}: {
  entries: CardPickEntry[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  emptyHint: string;
  size?: CardGridSize;
}) {
  if (entries.length === 0) {
    return (
      <p className="rounded-lg bg-surface-sunken px-3 py-6 text-center text-xs text-slate-500 ring-1 ring-surface-border">
        {emptyHint}
      </p>
    );
  }
  return (
    <ul
      className={cn(
        'grid min-h-0 gap-3 rounded-lg bg-surface-sunken p-3 ring-1 ring-surface-border',
        size === 'small'
          ? 'grid-cols-4 sm:grid-cols-5 lg:grid-cols-6'
          : size === 'large'
            ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
            : 'grid-cols-3 sm:grid-cols-4 lg:grid-cols-5',
      )}
    >
      {entries.map((entry) => {
        const active = selected.has(entry.userCardId);
        return (
          <li key={entry.userCardId} className="relative min-w-0">
            <button
              type="button"
              onClick={() => onToggle(entry.userCardId)}
              aria-pressed={active}
              aria-label={`${entry.displayTitle}${entry.copyTag ? ` ${entry.copyTag}` : ''}`}
              className={cn(
                'block w-full rounded-2xl ring-2 ring-offset-2 ring-offset-surface-sunken transition',
                active ? 'ring-emerald-400' : 'ring-transparent hover:ring-slate-500',
              )}
            >
              <WikiCard
                card={entry.face}
                interactive={false}
                size={cardContentSize(size)}
                gridDensity={size}
                action={null}
              />
            </button>
            {active ? (
              <span
                aria-hidden
                className="absolute left-1/2 top-2 flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full bg-emerald-500 text-emerald-950 shadow"
              >
                <Check className="h-4 w-4" />
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
