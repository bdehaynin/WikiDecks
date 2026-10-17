'use client';

import { Bookmark } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import { RARITY_CODES, RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { RARITY_TEXT } from '@/lib/rarity-styles';
import { RarityFilterChip } from './rarity-filters';
import { CardGridSizeControl, type CardGridSize } from './card-grid-size';

const TIERS = [...RARITY_TIERS].reverse();
const SHORT_RARITY_LABELS = RARITY_CODES;

export function CatalogStatistics({
  counts,
  total,
  busy,
}: {
  counts: Partial<Record<RarityTier, number>>;
  total: number;
  busy: boolean;
}) {
  return (
    <section
      className="panel space-y-2 p-3 sm:p-4"
      aria-label="Catalog statistics"
      aria-busy={busy}
    >
      <dl className="grid grid-cols-3 gap-x-2 gap-y-2 sm:grid-cols-6 sm:gap-x-4">
        {TIERS.map((tier) => (
          <div key={tier} className="flex min-w-0 items-baseline gap-1.5 whitespace-nowrap">
            <dt className={cn('text-xs font-semibold sm:text-sm', RARITY_TEXT[tier])}>
              <span aria-hidden="true" title={RARITY_LABELS[tier]}>
                {SHORT_RARITY_LABELS[tier]}
              </span>
              <span className="sr-only">{RARITY_LABELS[tier]}</span>
            </dt>
            <dd className="min-w-0 truncate font-mono text-xs font-bold tabular-nums text-white sm:text-sm">
              {busy ? '…' : formatNumber(counts[tier] ?? 0)}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-slate-400 sm:text-sm" role="status">
        {busy
          ? 'Updating cards…'
          : `${formatNumber(total)} ${total === 1 ? 'card' : 'cards'} found`}
      </p>
    </section>
  );
}

export function CatalogFilterBar({
  wishlistOnly,
  canWishlist,
  onWishlist,
  selected,
  onToggle,
  onClear,
  size,
  onSizeChange,
}: {
  wishlistOnly: boolean;
  canWishlist: boolean;
  onWishlist: () => void;
  selected: ReadonlySet<RarityTier>;
  onToggle: (tier: RarityTier) => void;
  onClear: () => void;
  size: CardGridSize;
  onSizeChange: (size: CardGridSize) => void;
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-x-2 gap-y-2"
      role="group"
      aria-label="Catalog filters"
    >
      <button
        type="button"
        onClick={onWishlist}
        disabled={!canWishlist}
        aria-pressed={wishlistOnly}
        title={canWishlist ? 'Show cards on your wishlist' : 'Sign in to filter your wishlist'}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm',
          wishlistOnly
            ? 'border-emerald-400 bg-emerald-500/15 text-emerald-300'
            : 'border-transparent bg-white/5 text-slate-400 hover:border-emerald-500/40 hover:text-emerald-300',
        )}
      >
        <Bookmark
          className="h-3.5 w-3.5"
          aria-hidden
          fill={wishlistOnly ? 'currentColor' : 'none'}
        />
        Wishlist
      </button>
      <div
        className="flex min-w-0 flex-1 flex-wrap gap-1.5"
        role="group"
        aria-label="Rarity filter"
      >
        <RarityFilterChip active={selected.size === 0} label="All" onClick={onClear} compact />
        {TIERS.map((tier) => (
          <RarityFilterChip
            key={tier}
            tier={tier}
            label={SHORT_RARITY_LABELS[tier]}
            active={selected.has(tier)}
            onClick={() => onToggle(tier)}
            compact
            ariaLabel={`${RARITY_LABELS[tier]} rarity`}
          />
        ))}
      </div>
      <CardGridSizeControl size={size} onChange={onSizeChange} />
    </div>
  );
}
