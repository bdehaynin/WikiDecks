'use client';

/**
 * components/wishlist-bulk-remove.tsx
 * ---------------------------------------------------------------------------
 * Emptying the wishlist from the Catalog's Wishlist filter. Adding cards is
 * one click per collection, so taking them off has to be quick too:
 *
 * - "Select multiple" turns each card into a checkbox; the bar at the bottom
 *   offers "Select all" (every match of the current search and rarities, up
 *   to the bulk limit) and "Remove".
 * - "Clear wishlist…" empties the whole wishlist after a confirmation.
 *
 * Both go through `POST /api/wishlist/unwant/bulk`. Only the wishlist row
 * changes: cards, copies and coins are never touched.
 */

import { useCallback, useEffect, useState } from 'react';
import { Check, ListChecks, Loader2, Trash2, X } from 'lucide-react';

import { errorMessage, getCatalogue, listWishlist, unwantWishlistBulk } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import type { RarityTier } from '@/lib/scoring';

import { ConfirmDialog } from './confirm-dialog';

/** Same cap as the server's `WISHLIST_BULK_MAX`. */
export const WISHLIST_REMOVE_MAX = 500;
const SELECT_ALL_PAGE = 100;

export interface WishlistBulkFilters {
  q: string;
  rarities: RarityTier[];
}

function cards(count: number) {
  return `${formatNumber(count)} ${count === 1 ? 'card' : 'cards'}`;
}

/**
 * Selection state and actions for the Wishlist filter. `active` is true
 * while a signed-in player looks at their wishlist; leaving the filter
 * drops the selection.
 */
export function useWishlistBulkRemove({
  active,
  visibleTitles,
  totalCount,
  filters,
  onChanged,
  userId = null,
}: {
  active: boolean;
  /** Titles of the wishlist cards on screen, in grid order. */
  visibleTitles: string[];
  /** Every wishlist card matching the current search and rarities. */
  totalCount: number;
  filters: WishlistBulkFilters;
  /** Reload the grid after a removal. */
  onChanged: () => void;
  /** The signed-in player, so "Clear wishlist" can say how many cards go. */
  userId?: string | null;
}) {
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [confirm, setConfirm] = useState<'selected' | 'all' | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectingAll, setSelectingAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Whole wishlist size, filters ignored; null until known. */
  const [wishlistTotal, setWishlistTotal] = useState<number | null>(null);

  useEffect(() => {
    if (active) return;
    setSelecting(false);
    setSelected(new Set());
    setConfirm(null);
    setNotice(null);
    setError(null);
  }, [active]);

  // A new search or rarity filter starts a new selection.
  const filterKey = `${filters.q}|${filters.rarities.join(',')}`;
  useEffect(() => {
    setSelected(new Set());
  }, [filterKey]);

  const toggle = useCallback((title: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(title)) next.delete(title);
      else next.add(title);
      return next;
    });
  }, []);

  const startSelecting = useCallback(() => {
    setSelecting(true);
    setSelected(new Set());
    setNotice(null);
    setError(null);
  }, []);

  const stopSelecting = useCallback(() => {
    setSelecting(false);
    setSelected(new Set());
  }, []);

  const everythingSelected =
    selected.size > 0 && selected.size >= Math.min(totalCount, WISHLIST_REMOVE_MAX);

  /** Select every match of the current filters, fetching pages not loaded yet. */
  const selectAll = useCallback(async () => {
    if (totalCount <= visibleTitles.length) {
      setSelected(new Set(visibleTitles));
      return;
    }
    setSelectingAll(true);
    setError(null);
    try {
      const titles = new Set(visibleTitles);
      const wanted = Math.min(totalCount, WISHLIST_REMOVE_MAX);
      for (let offset = 0; titles.size < wanted && offset < totalCount;) {
        const page = await getCatalogue({
          q: filters.q,
          rarities: filters.rarities,
          sort: 'name-asc',
          wishlistOnly: true,
          limit: SELECT_ALL_PAGE,
          offset,
        });
        if (page.cards.length === 0) break;
        for (const card of page.cards) {
          if (titles.size >= wanted) break;
          titles.add(card.wikiTitle);
        }
        offset += page.cards.length;
      }
      setSelected(titles);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not select every card.'));
    } finally {
      setSelectingAll(false);
    }
  }, [filters.q, filters.rarities, totalCount, visibleTitles]);

  const remove = useCallback(async () => {
    const mode = confirm;
    if (!mode || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result =
        mode === 'all'
          ? await unwantWishlistBulk({ all: true })
          : await unwantWishlistBulk({ wikiTitles: [...selected] });
      setConfirm(null);
      setSelecting(false);
      setSelected(new Set());
      setNotice(
        mode === 'all'
          ? `Your wishlist is empty. ${cards(result.removed)} removed.`
          : `Removed ${cards(result.removed)} from your wishlist.`,
      );
      onChanged();
    } catch (cause) {
      setConfirm(null);
      setError(errorMessage(cause, 'Could not update your wishlist.'));
    } finally {
      setBusy(false);
    }
  }, [busy, confirm, onChanged, selected]);

  return {
    active,
    selecting,
    selected,
    toggle,
    startSelecting,
    stopSelecting,
    everythingSelected,
    selectAll,
    clearSelection: () => setSelected(new Set()),
    selectingAll,
    totalCount,
    confirm,
    askRemoveSelected: () => setConfirm('selected'),
    askClearAll: () => {
      setConfirm('all');
      setWishlistTotal(null);
      if (!userId) return;
      // The grid only shows what the filters match; the clear removes it all.
      listWishlist(userId, { limit: 1 })
        .then((result) => setWishlistTotal(result.total))
        .catch(() => setWishlistTotal(null));
    },
    wishlistTotal,
    cancelConfirm: () => (busy ? undefined : setConfirm(null)),
    remove,
    busy,
    notice,
    error,
  };
}

export type WishlistBulkRemove = ReturnType<typeof useWishlistBulkRemove>;

/**
 * The line above the grid while the Wishlist filter is on: enter selection,
 * clear everything, and the result of the last removal.
 */
export function WishlistBulkTools({ bulk }: { bulk: WishlistBulkRemove }) {
  if (!bulk.active) return null;
  const empty = bulk.totalCount === 0;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={bulk.selecting ? bulk.stopSelecting : bulk.startSelecting}
          aria-pressed={bulk.selecting}
          disabled={empty && !bulk.selecting}
          className={cn(
            'btn-ghost min-h-9 whitespace-nowrap px-2.5 text-xs sm:text-sm',
            bulk.selecting && 'border-emerald-400/40 text-emerald-700 dark:text-emerald-300',
          )}
        >
          {bulk.selecting ? (
            <X className="h-4 w-4" aria-hidden />
          ) : (
            <ListChecks className="h-4 w-4" aria-hidden />
          )}
          {bulk.selecting ? 'Exit selection' : 'Select multiple'}
        </button>
        <button
          type="button"
          onClick={bulk.askClearAll}
          disabled={empty || bulk.busy}
          className="btn-ghost min-h-9 whitespace-nowrap border-red-500/30 px-2.5 text-xs text-red-700 hover:bg-red-500/10 dark:text-red-300 sm:text-sm"
        >
          <Trash2 className="h-4 w-4" aria-hidden />
          Clear wishlist…
        </button>
      </div>
      {bulk.notice ? (
        <p
          role="status"
          className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200"
        >
          {bulk.notice}
        </p>
      ) : null}
      {bulk.error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-200"
        >
          {bulk.error}
        </p>
      ) : null}
      {bulk.confirm === 'all' ? (
        <ConfirmDialog
          title="Clear your wishlist?"
          confirmLabel={
            bulk.busy
              ? 'Clearing…'
              : bulk.wishlistTotal !== null
                ? `Remove all ${cards(bulk.wishlistTotal)}`
                : 'Clear wishlist'
          }
          danger
          busy={bulk.busy}
          onConfirm={() => void bulk.remove()}
          onCancel={bulk.cancelConfirm}
        >
          {bulk.wishlistTotal !== null
            ? `This takes all ${cards(bulk.wishlistTotal)} off your wishlist, including any your current filters hide.`
            : 'This takes every card off your wishlist, including any hidden by your current filters.'}{' '}
          Your collection and WikiCoins stay as they are, and you can add cards back from the
          catalog.
        </ConfirmDialog>
      ) : null}
      {bulk.confirm === 'selected' ? (
        <ConfirmDialog
          title={`Remove ${cards(bulk.selected.size)}?`}
          confirmLabel={bulk.busy ? 'Removing…' : 'Remove'}
          danger
          busy={bulk.busy}
          onConfirm={() => void bulk.remove()}
          onCancel={bulk.cancelConfirm}
        >
          {bulk.selected.size === 1 ? 'This card leaves' : 'These cards leave'} your wishlist. Your
          collection and WikiCoins stay as they are.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/** The tick in a card's corner while selecting. */
export function WishlistSelectCheck({ title, bulk }: { title: string; bulk: WishlistBulkRemove }) {
  const checked = bulk.selected.has(title);
  return (
    <button
      type="button"
      onClick={() => bulk.toggle(title)}
      aria-pressed={checked}
      aria-label={`${checked ? 'Deselect' : 'Select'} ${title}`}
      className={cn(
        'rounded-md border p-1 shadow-sm backdrop-blur-sm',
        checked
          ? 'border-emerald-300 bg-emerald-400 text-emerald-950'
          : 'border-white/60 bg-black/50 text-white',
      )}
    >
      {checked ? <Check className="h-4 w-4" aria-hidden /> : <span className="block h-4 w-4" />}
    </button>
  );
}

/**
 * The bar pinned at the bottom while selecting. It sits above the phone tab
 * bar (hidden from xl up), like the Collection's selection bar.
 */
export function WishlistSelectionBar({ bulk }: { bulk: WishlistBulkRemove }) {
  if (!bulk.active || !bulk.selecting) return null;
  const capped = bulk.totalCount > WISHLIST_REMOVE_MAX;
  return (
    <div
      role="toolbar"
      aria-label="Wishlist selection"
      className="fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-2xl rounded-2xl border border-white/10 bg-zinc-950/95 p-2 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:p-3 xl:bottom-4"
    >
      <div className="flex items-center gap-2 overflow-x-auto whitespace-nowrap [scrollbar-width:none] sm:flex-wrap sm:overflow-visible">
        <span className="mr-1 shrink-0 text-sm text-slate-300">
          <strong className="text-emerald-300">{formatNumber(bulk.selected.size)}</strong> selected
        </span>
        {bulk.everythingSelected ? (
          <button type="button" className="btn-ghost shrink-0" onClick={bulk.clearSelection}>
            Deselect all
          </button>
        ) : (
          <button
            type="button"
            className="btn-ghost shrink-0"
            onClick={() => void bulk.selectAll()}
            disabled={bulk.selectingAll || bulk.totalCount === 0}
          >
            {bulk.selectingAll ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {capped ? `Select first ${formatNumber(WISHLIST_REMOVE_MAX)}` : 'Select all'}
          </button>
        )}
        <button
          type="button"
          className="btn-danger shrink-0"
          onClick={bulk.askRemoveSelected}
          disabled={bulk.selected.size === 0 || bulk.busy}
        >
          <Trash2 className="h-4 w-4" aria-hidden />
          Remove
        </button>
      </div>
    </div>
  );
}
