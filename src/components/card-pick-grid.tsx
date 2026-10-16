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

import { WikiCard } from './wiki-card';

export interface CardPickEntry {
  userCardId: string;
  displayTitle: string;
  /** `#n` tag when the same card appears more than once in its list. */
  copyTag: string | null;
  face: DisplayCard;
  disabledReason?: string | null;
}

export function CardPickGrid({
  entries,
  selected,
  onToggle,
  emptyHint,
}: {
  entries: CardPickEntry[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  emptyHint: string;
}) {
  if (entries.length === 0) {
    return (
      <p className="rounded-lg bg-surface-sunken px-3 py-6 text-center text-xs text-slate-500 ring-1 ring-surface-border">
        {emptyHint}
      </p>
    );
  }
  return (
    <ul className="grid max-h-96 grid-cols-2 gap-3 overflow-y-auto rounded-lg bg-surface-sunken p-3 ring-1 ring-surface-border sm:grid-cols-3 lg:grid-cols-4">
      {entries.map((entry) => {
        const active = selected.has(entry.userCardId);
        const disabled = Boolean(entry.disabledReason);
        return (
          <li key={entry.userCardId} className="relative min-w-0">
            <button
              type="button"
              onClick={() => onToggle(entry.userCardId)}
              aria-pressed={active}
              aria-label={`${entry.displayTitle}${entry.copyTag ? ` ${entry.copyTag}` : ''}`}
              disabled={disabled}
              title={entry.disabledReason ?? undefined}
              className={cn(
                'block w-full rounded-2xl ring-2 ring-offset-2 ring-offset-surface-sunken transition disabled:cursor-not-allowed disabled:opacity-50',
                active ? 'ring-emerald-400' : 'ring-transparent hover:ring-slate-500',
              )}
            >
              <WikiCard card={entry.face} interactive={false} action={null} />
            </button>
            {disabled ? (
              <span className="absolute inset-x-2 bottom-2 rounded bg-black/75 px-2 py-1 text-center text-[10px] text-slate-200">
                {entry.disabledReason === 'Favorite'
                  ? 'Favorite cards are protected'
                  : entry.disabledReason === 'Auction'
                    ? 'Listed for auction'
                    : 'Already in a pending trade'}
              </span>
            ) : null}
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
