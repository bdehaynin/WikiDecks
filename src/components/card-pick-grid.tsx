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

import { memo, useCallback, useEffect, useRef } from 'react';
import { Check, Heart } from 'lucide-react';

import type { DisplayCard } from '@/lib/card-types';
import { cn } from '@/lib/cn';
import type { CardGridSize } from './card-grid-size';
import { cardContentSize } from './card-grid-size';

import { cardFacts, WikiCard } from './wiki-card';

export interface CardPickEntry {
  userCardId: string;
  displayTitle: string;
  /** `#n` tag when the same card appears more than once in its list. */
  copyTag: string | null;
  face: DisplayCard;
  /** Short reason the copy can't be picked (e.g. "Favorite"); null when free. */
  lockLabel?: string | null;
  /** Whose wishlist has the card: "On their wishlist", or null. */
  wishLabel?: string | null;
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
  const latest = useRef(onToggle);
  useEffect(() => {
    latest.current = onToggle;
  });
  const toggle = useCallback((id: string) => latest.current(id), []);
  if (entries.length === 0) {
    return (
      <p className="rounded-lg bg-surface-sunken px-3 py-6 text-center text-xs text-ink-muted ring-1 ring-surface-border">
        {emptyHint}
      </p>
    );
  }
  return (
    <ul
      className={cn(
        'isolate grid min-h-0 gap-3 rounded-lg bg-surface-sunken p-3 ring-1 ring-surface-border',
        size === 'small'
          ? 'grid-cols-4 sm:grid-cols-5 lg:grid-cols-6'
          : size === 'large'
            ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
            : 'grid-cols-3 sm:grid-cols-4 lg:grid-cols-5',
      )}
    >
      {entries.map((entry) => (
        <PickTile
          key={entry.userCardId}
          entry={entry}
          active={selected.has(entry.userCardId)}
          size={size}
          onToggle={toggle}
        />
      ))}
    </ul>
  );
}

/** Remembered, so one tick redraws one tile and not the thousands around it. */
const PickTile = memo(function PickTile({
  entry,
  active,
  size,
  onToggle,
}: {
  entry: CardPickEntry;
  active: boolean;
  size: CardGridSize;
  onToggle: (id: string) => void;
}) {
  const lockLabel = entry.lockLabel ?? null;
  // A locked copy can still be un-picked (e.g. a counter-offer prefill).
  const blocked = lockLabel !== null && !active;
  return (
    <li className="relative min-w-0">
      <button
        type="button"
        onClick={() => onToggle(entry.userCardId)}
        disabled={blocked}
        aria-pressed={active}
        aria-label={`${entry.displayTitle}${entry.copyTag ? ` ${entry.copyTag}` : ''}${
          lockLabel ? ` (${lockLabel}, can't be traded)` : ''
        }${entry.wishLabel ? `, ${entry.wishLabel.toLowerCase()}` : ''}`}
        aria-description={cardFacts(entry.face)}
        title={lockLabel ? `${lockLabel}: can't be traded` : undefined}
        className={cn(
          'block w-full rounded-2xl ring-2 ring-offset-2 ring-offset-surface-sunken transition',
          active ? 'ring-emerald-400' : 'ring-transparent hover:ring-slate-500',
          blocked && 'cursor-not-allowed opacity-45 grayscale hover:ring-transparent',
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
      {entry.wishLabel ? (
        <span
          aria-hidden
          title={entry.wishLabel}
          className="absolute right-1.5 top-1.5 z-30 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900/80 shadow"
        >
          <Heart className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
        </span>
      ) : null}
      {lockLabel ? (
        <span
          aria-hidden
          className="pointer-events-none absolute bottom-2 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-full bg-slate-900/90 px-2 py-0.5 text-[10px] font-semibold text-white shadow"
        >
          {lockLabel}
        </span>
      ) : null}
      {active ? (
        <span
          aria-hidden
          className="absolute left-1/2 top-2 z-30 flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full bg-emerald-500 text-emerald-950 shadow"
        >
          <Check className="h-4 w-4" />
        </span>
      ) : null}
    </li>
  );
});
