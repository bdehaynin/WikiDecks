'use client';

import { EyeOff, Heart } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { RARITY_TEXT } from '@/lib/rarity-styles';
import { RarityFilterChip } from './rarity-filters';

const TIERS = [...RARITY_TIERS].reverse();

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
    <section className="panel space-y-3 p-4" aria-label="Catalog statistics" aria-busy={busy}>
      <dl className="flex flex-wrap gap-x-5 gap-y-2">
        {TIERS.map((tier) => (
          <div key={tier} className="flex items-baseline gap-2">
            <dt className={cn('text-sm', RARITY_TEXT[tier])}>{RARITY_LABELS[tier]}</dt>
            <dd className="font-mono font-bold tabular-nums text-ink">
              {busy ? '…' : formatNumber(counts[tier] ?? 0)}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-ink-muted" role="status">
        {busy
          ? 'Updating cards…'
          : `${formatNumber(total)} ${total === 1 ? 'card' : 'cards'} found`}
      </p>
    </section>
  );
}

/** Corner tag on a catalogue card the signed-in player already owns. */
export function CatalogOwnedBadge() {
  return (
    <span className="rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
      Owned
    </span>
  );
}

export function CatalogFilterBar({
  wishlistOnly,
  canWishlist,
  onWishlist,
  hideOwned = false,
  onHideOwned,
  selected,
  onToggle,
  onClear,
}: {
  wishlistOnly: boolean;
  canWishlist: boolean;
  onWishlist: () => void;
  /** Signed-in only: drop cards the player already owns from the grid. */
  hideOwned?: boolean;
  onHideOwned?: () => void;
  selected: ReadonlySet<RarityTier>;
  onToggle: (tier: RarityTier) => void;
  onClear: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3" role="group" aria-label="Catalog filters">
      <button
        type="button"
        onClick={onWishlist}
        disabled={!canWishlist}
        aria-pressed={wishlistOnly}
        title={canWishlist ? 'Show cards on your wishlist' : 'Sign in to filter your wishlist'}
        className={cn(
          'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
          wishlistOnly
            ? 'border-rose-400 bg-rose-500/15 text-rose-700 dark:text-rose-300'
            : 'border-transparent bg-white/5 text-ink-muted hover:border-rose-500/40 hover:text-rose-400',
        )}
      >
        <Heart className="h-4 w-4" aria-hidden fill={wishlistOnly ? 'currentColor' : 'none'} />
        Wishlist
      </button>
      {onHideOwned ? (
        <button
          type="button"
          onClick={onHideOwned}
          aria-pressed={hideOwned}
          title="Hide cards you already own"
          className={cn(
            'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium transition-colors',
            hideOwned
              ? 'border-sky-400 bg-sky-500/15 text-sky-700 dark:text-sky-300'
              : 'border-transparent bg-white/5 text-ink-muted hover:border-sky-500/40 hover:text-sky-400',
          )}
        >
          <EyeOff className="h-4 w-4" aria-hidden />
          Hide owned
        </button>
      ) : null}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Rarity filter">
        <RarityFilterChip active={selected.size === 0} label="All" onClick={onClear} />
        {TIERS.map((tier) => (
          <RarityFilterChip
            key={tier}
            tier={tier}
            label={RARITY_LABELS[tier]}
            active={selected.has(tier)}
            onClick={() => onToggle(tier)}
          />
        ))}
      </div>
    </div>
  );
}
