'use client';

import Link from 'next/link';
import { EyeOff, Heart, SlidersHorizontal } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { RARITY_TEXT } from '@/lib/rarity-styles';
import { RarityFilters } from './rarity-filters';

/** How many cards of each rarity, Common first like the filter chips below it. */
export function RarityCounts({
  counts,
  busy = false,
  className,
}: {
  counts: Partial<Record<RarityTier, number>>;
  busy?: boolean;
  className?: string;
}) {
  return (
    <dl className={cn('flex flex-wrap gap-x-3 gap-y-1 text-xs', className)}>
      {RARITY_TIERS.map((tier) => (
        <div key={tier} className="flex items-baseline gap-1">
          <dt className={RARITY_TEXT[tier]}>{RARITY_LABELS[tier]}</dt>
          <dd className="font-mono tabular-nums text-ink-muted">
            {busy ? '…' : formatNumber(counts[tier] ?? 0)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * One slim line: the matching total first, then the per-rarity split. It
 * used to be a full panel, which pushed the first cards below the fold on
 * phones.
 */
export function CatalogStatistics({
  counts,
  total,
  capped = false,
  busy,
}: {
  counts: Partial<Record<RarityTier, number>>;
  total: number;
  /** There are more matches than were counted: the split would only cover those counted. */
  capped?: boolean;
  busy: boolean;
}) {
  return (
    <section
      className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-1"
      aria-label="Catalog statistics"
      aria-busy={busy}
    >
      <p className="text-sm font-semibold text-ink" role="status">
        {busy
          ? 'Updating cards…'
          : `${formatNumber(total)}${capped ? '+' : ''} ${total === 1 && !capped ? 'card' : 'cards'} found`}
      </p>
      {capped && !busy ? null : <RarityCounts counts={counts} busy={busy} />}
    </section>
  );
}

/**
 * Phone-only "Filters" button: the filter chips fold away under it so the
 * cards start on the first screen. Desktop always shows the chips.
 */
export function CatalogFiltersToggle({
  open,
  active,
  onToggle,
}: {
  open: boolean;
  active: number;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls="catalog-filter-row"
      className="inline-flex items-center gap-2 rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body sm:hidden"
    >
      <SlidersHorizontal className="h-4 w-4" aria-hidden />
      Filters
      {active > 0 ? (
        <span className="rounded-full bg-sky-500/20 px-1.5 font-mono text-xs text-sky-700 dark:text-sky-300">
          {active}
        </span>
      ) : null}
    </button>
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
  signInHref = '/login?callbackUrl=%2Fcatalog',
}: {
  wishlistOnly: boolean;
  canWishlist: boolean;
  /** Where a visitor goes to sign in before using the wishlist filter. */
  signInHref?: string;
  onWishlist: () => void;
  /** Signed-in only: drop cards the player already owns from the grid. */
  hideOwned?: boolean;
  onHideOwned?: () => void;
  selected: ReadonlySet<RarityTier>;
  onToggle: (tier: RarityTier) => void;
  onClear: () => void;
}) {
  return (
    // On phones and tablets the parent row lays these out itself, so its card size
    // buttons sit beside the first chips instead of taking a line of their own.
    <div
      className="flex flex-wrap items-center gap-3 max-lg:contents"
      role="group"
      aria-label="Catalog filters"
    >
      {canWishlist ? (
        <button
          type="button"
          onClick={onWishlist}
          aria-pressed={wishlistOnly}
          className={cn(
            'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium transition-colors max-sm:min-h-8 max-sm:gap-1 max-sm:px-2 max-sm:text-xs',
            wishlistOnly
              ? 'border-amber-400 bg-amber-400/15 text-amber-800 dark:text-amber-300'
              : 'border-transparent bg-white/5 text-ink-muted hover:border-amber-500/40 hover:text-amber-600 dark:hover:text-amber-300',
          )}
        >
          <Heart
            className={cn('h-4 w-4', wishlistOnly && 'text-amber-500 dark:text-amber-400')}
            aria-hidden
            fill={wishlistOnly ? 'currentColor' : 'none'}
          />
          Wishlist
        </button>
      ) : (
        // Visitors see why the filter is off and can act on it, on a phone too
        // (a hover tooltip never shows there).
        <Link
          href={signInHref}
          className="inline-flex items-center gap-2 rounded-full border border-dashed border-amber-500/40 px-3 py-1 text-sm font-medium text-ink-muted transition-colors hover:text-amber-600 dark:hover:text-amber-300"
        >
          <Heart className="h-4 w-4" aria-hidden />
          Sign in for your wishlist
        </Link>
      )}
      {onHideOwned ? (
        <button
          type="button"
          onClick={onHideOwned}
          aria-pressed={hideOwned}
          className={cn(
            'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium transition-colors max-sm:min-h-8 max-sm:gap-1 max-sm:px-2 max-sm:text-xs',
            hideOwned
              ? 'border-sky-400 bg-sky-500/15 text-sky-700 dark:text-sky-300'
              : 'border-transparent bg-white/5 text-ink-muted hover:border-sky-500/40 hover:text-sky-400',
          )}
        >
          <EyeOff className="h-4 w-4" aria-hidden />
          Hide owned
        </button>
      ) : null}
      <div className="max-lg:order-last max-lg:w-full">
        <RarityFilters shortOnPhones selected={selected} onToggle={onToggle} onClear={onClear} />
      </div>
    </div>
  );
}
