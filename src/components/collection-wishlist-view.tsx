'use client';

/**
 * components/collection-wishlist-view.tsx
 * ---------------------------------------------------------------------------
 * The signed-in player's own wishlist, managed from the Collection section.
 *
 * Cards reach the wishlist in bulk (a whole set, or a catalog selection), so
 * this view removes them in bulk too: select several, select a page, or
 * clear everything behind a confirmation. The list is read one page at a
 * time because one tap on a set can add hundreds of rows.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  Check,
  ExternalLink,
  Gavel,
  Heart,
  ListChecks,
  Loader2,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';

import {
  errorMessage,
  listWishlist,
  toDisplayCardFromWishlist,
  unwantWishlistBulk,
  type WishlistCardView,
} from '@/lib/api-client';
import { cardNeighbours } from '@/lib/card-neighbours';
import type { DisplayCard } from '@/lib/card-types';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';
import { useDebouncedValue } from '@/lib/use-debounced-value';

import { CardDetailsModal } from './cards/card-details-modal';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
import { LoadError } from './load-error';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { ArtworkFallback, WikiCard } from './wiki-card';
import { cardGridClassName } from './card-grid-size';

const PAGE_SIZE = 60;

export function CollectionWishlistView() {
  const { data: session, status } = useSession();
  const userId = session?.user?.id ?? null;
  const { isPro } = usePlayer();
  const { notify } = useToast();

  const [cards, setCards] = useState<WishlistCardView[]>([]);
  const [total, setTotal] = useState(0);
  const [lots, setLots] = useState(0);
  const [friendsHave, setFriendsHave] = useState(0);
  // The bell leads here with the friends' cards already picked out.
  const askedFriends = useSearchParams()?.get('show') === 'friends';
  const [friendsOnly, setFriendsOnly] = useState(askedFriends);
  useEffect(() => {
    if (askedFriends) setFriendsOnly(true);
  }, [askedFriends]);
  const [pageIndex, setPageIndex] = useState(0);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [details, setDetails] = useState<DisplayCard | null>(null);
  /** The list behind the card window is out of date. */
  const [stale, setStale] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(
    async (page: number) => {
      if (!userId) return;
      const id = ++requestId.current;
      setIsLoading(true);
      setError(null);
      try {
        const result = await listWishlist(userId, {
          limit: PAGE_SIZE,
          offset: page * PAGE_SIZE,
          q: debouncedSearch,
          ...(friendsOnly ? { friendsHave: true } : {}),
        });
        if (id !== requestId.current) return;
        // Removing the last rows of a later page leaves it empty: step back.
        if (result.cards.length === 0 && page > 0 && result.total > 0) {
          void load(Math.max(0, Math.ceil(result.total / PAGE_SIZE) - 1));
          return;
        }
        setCards(result.cards);
        setTotal(result.total);
        setLots(result.lots ?? 0);
        setFriendsHave(result.friendsHave ?? 0);
        setPageIndex(page);
        setSelected(new Set());
      } catch (cause) {
        if (id === requestId.current)
          setError(errorMessage(cause, 'Could not load your wishlist.'));
      } finally {
        if (id === requestId.current) setIsLoading(false);
      }
    },
    [userId, debouncedSearch, friendsOnly],
  );

  useEffect(() => {
    void load(0);
  }, [load]);
  // For an answer that arrives after the player changed the search or the page.
  const reloadShown = useRef(() => load(pageIndex));
  useEffect(() => {
    reloadShown.current = () => load(pageIndex);
  }, [load, pageIndex]);

  function toggle(title: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(title)) next.delete(title);
      else next.add(title);
      return next;
    });
  }

  async function remove(titles: string[]) {
    if (titles.length === 0 || busy) return;
    setBusy(true);
    try {
      const { removed } = await unwantWishlistBulk({ wikiTitles: titles });
      notify(
        `${formatNumber(removed)} card${removed === 1 ? '' : 's'} removed from your wishlist.`,
        'success',
      );
      await reloadShown.current();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not update your wishlist.'));
    } finally {
      setBusy(false);
    }
  }

  async function clearAll() {
    if (busy) return;
    setBusy(true);
    try {
      const { removed } = await unwantWishlistBulk({ all: true });
      notify(
        `Wishlist cleared: ${formatNumber(removed)} card${removed === 1 ? '' : 's'} removed.`,
        'success',
      );
      setConfirmClear(false);
      setSelecting(false);
      await load(0);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not clear your wishlist.'));
    } finally {
      setBusy(false);
    }
  }

  if (status === 'loading' || (isLoading && cards.length === 0 && !error)) {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
        <span className="sr-only">Loading your wishlist</span>
      </div>
    );
  }

  if (error && cards.length === 0) {
    return <LoadError message={error} onRetry={() => load(0)} />;
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const allOnPage = cards.length > 0 && cards.every((card) => selected.has(card.wikiTitle));

  return (
    <div className="space-y-4">
      {total > 0 || debouncedSearch || selecting || friendsOnly ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* The empty box below already says it. */}
          {total > 0 || debouncedSearch ? (
            <p className="text-sm text-ink-muted">
              <span className="font-mono tabular-nums text-ink">{formatNumber(total)}</span>{' '}
              {debouncedSearch ? 'matching' : 'wanted'} card{total === 1 ? '' : 's'}. Anyone who can
              see your profile sees your wishlist.
            </p>
          ) : null}
          {total > 0 || selecting || friendsOnly ? (
            <div className="flex flex-wrap gap-2">
              {(friendsHave > 0 || friendsOnly) && !selecting ? (
                <button
                  type="button"
                  onClick={() => setFriendsOnly((active) => !active)}
                  aria-pressed={friendsOnly}
                  className={cn(
                    'btn-ghost min-h-9 px-2.5 text-xs sm:text-sm',
                    friendsOnly && 'border-emerald-400/40 text-emerald-700 dark:text-emerald-300',
                  )}
                >
                  <Users className="h-4 w-4" aria-hidden />
                  Friends have {formatNumber(friendsHave)}
                </button>
              ) : null}
              {lots > 0 && !selecting ? (
                <Link
                  href="/auctions?show=wished"
                  className="btn-ghost min-h-9 px-2.5 text-xs sm:text-sm"
                >
                  <Gavel className="h-4 w-4" aria-hidden />
                  {formatNumber(lots)} at auction
                </Link>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setSelecting((active) => !active);
                  setSelected(new Set());
                }}
                aria-pressed={selecting}
                className={cn(
                  'btn-ghost min-h-9 px-2.5 text-xs sm:text-sm',
                  selecting && 'border-emerald-400/40 text-emerald-700 dark:text-emerald-300',
                )}
              >
                {selecting ? (
                  <X className="h-4 w-4" aria-hidden />
                ) : (
                  <ListChecks className="h-4 w-4" aria-hidden />
                )}
                {selecting ? 'Exit selection' : 'Select multiple'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                disabled={busy || debouncedSearch !== '' || friendsOnly || total === 0}
                aria-label="Clear wishlist"
                title={debouncedSearch ? 'Clear the search to empty the whole wishlist' : undefined}
                className="btn-ghost min-h-9 px-2.5 text-xs text-red-700 dark:text-red-300 sm:text-sm"
              >
                <Trash2 className="h-4 w-4" aria-hidden />
                <span className="sm:hidden">Clear</span>
                <span className="max-sm:hidden">Clear wishlist</span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {total > 0 || search || debouncedSearch || friendsOnly ? (
        <div className="panel p-4">
          <label htmlFor="wishlist-search" className="sr-only">
            Search
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden
            />
            <input
              id="wishlist-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search your wishlist…"
              className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
        </div>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}

      {cards.length === 0 ? (
        <EmptyState
          icon={<Heart className="h-9 w-9 text-ink-muted" aria-hidden />}
          title={
            debouncedSearch || friendsOnly ? 'No wanted card matches' : 'Your wishlist is empty'
          }
          description={
            debouncedSearch ? (
              'Try another search.'
            ) : friendsOnly ? null : (
              <>
                Wishlist cards from the{' '}
                <Link href="/catalog" className="text-ink-accent hover:underline">
                  Catalog
                </Link>{' '}
                or a whole set from{' '}
                <Link href="/collection/sets" className="text-ink-accent hover:underline">
                  Sets
                </Link>
                .
              </>
            )
          }
        />
      ) : (
        <>
          <ul className={cn(cardGridClassName('medium'), isLoading && 'opacity-60')}>
            {cards.map((row) => {
              const isSelected = selected.has(row.wikiTitle);
              return (
                <li key={row.wikiTitle} className="relative">
                  {row.playable === false ? (
                    <a
                      href={row.pageUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(event) => {
                        if (!selecting) return;
                        event.preventDefault();
                        toggle(row.wikiTitle);
                      }}
                      data-testid="wishlist-pending-tile"
                      className={cn(
                        'group flex aspect-[5/7] flex-col overflow-hidden rounded-2xl border-2 border-dashed bg-surface-raised transition-colors [container-type:inline-size] hover:border-blue-400/60',
                        isSelected ? 'border-emerald-400' : 'border-surface-border',
                      )}
                    >
                      <div className="min-h-0 flex-1 bg-gradient-to-br from-slate-600 to-slate-900">
                        <ArtworkFallback label={row.displayTitle} />
                      </div>
                      <div className="space-y-1 px-3 py-2.5">
                        <p className="line-clamp-2 text-sm font-semibold leading-snug text-ink">
                          {row.displayTitle}
                        </p>
                        <p className="text-xs text-ink-muted">Not in the game yet</p>
                        <p className="flex items-center gap-1 text-xs text-ink-accent group-hover:underline">
                          Read on Wikipedia
                          <ExternalLink className="h-3 w-3" aria-hidden />
                        </p>
                      </div>
                    </a>
                  ) : (
                    <WikiCard
                      card={toDisplayCardFromWishlist(row)}
                      size="md"
                      gridDensity="medium"
                      onSelect={selecting ? () => toggle(row.wikiTitle) : setDetails}
                    />
                  )}
                  {selecting ? (
                    <button
                      type="button"
                      onClick={() => toggle(row.wikiTitle)}
                      aria-pressed={isSelected}
                      aria-label={`${isSelected ? 'Deselect' : 'Select'} ${row.displayTitle}`}
                      className={cn(
                        'absolute right-2 top-2 z-30 rounded-md border p-1 shadow-sm backdrop-blur-sm',
                        isSelected
                          ? 'border-emerald-300 bg-emerald-400 text-emerald-950'
                          : 'border-white/60 bg-black/50 text-white',
                      )}
                    >
                      {isSelected ? (
                        <Check className="h-4 w-4" aria-hidden />
                      ) : (
                        <span className="block h-4 w-4" />
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void remove([row.wikiTitle])}
                      disabled={busy}
                      aria-label={`Remove ${row.displayTitle} from your wishlist`}
                      title="Remove from wishlist"
                      className="absolute right-2 top-2 z-30 rounded-lg bg-black/70 p-1.5 text-slate-300 ring-1 ring-white/20 transition-colors hover:bg-black/90 hover:text-white disabled:opacity-50"
                    >
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          {pageCount > 1 ? (
            <nav aria-label="Wishlist pages" className="flex items-center justify-center gap-3">
              <button
                type="button"
                className="btn-ghost"
                disabled={isLoading || pageIndex === 0}
                onClick={() => void load(pageIndex - 1)}
              >
                Previous
              </button>
              <span className="text-sm text-ink-muted">
                Page {pageIndex + 1} / {pageCount}
              </span>
              <button
                type="button"
                className="btn-ghost"
                disabled={isLoading || pageIndex + 1 >= pageCount}
                onClick={() => void load(pageIndex + 1)}
              >
                Next
              </button>
            </nav>
          ) : null}
        </>
      )}

      {selecting ? (
        <div className="fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-xl items-center gap-2 whitespace-nowrap rounded-2xl border border-white/10 bg-zinc-950/95 p-2 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:p-3 xl:bottom-4">
          <span className="mr-auto pl-1 text-sm text-slate-300 sm:mr-1">
            <strong className="text-emerald-300">{selected.size}</strong> selected
          </span>
          <button
            type="button"
            className="btn-ghost px-2.5 text-xs sm:px-4 sm:text-sm"
            disabled={cards.length === 0}
            onClick={() =>
              setSelected(allOnPage ? new Set() : new Set(cards.map((card) => card.wikiTitle)))
            }
          >
            {allOnPage ? 'Deselect page' : 'Select page'}
          </button>
          <button
            type="button"
            className="btn-ghost border-red-500/30 px-2.5 text-xs text-red-700 hover:bg-red-500/10 dark:text-red-300 sm:px-4 sm:text-sm"
            disabled={selected.size === 0 || busy}
            aria-label="Remove selected"
            onClick={() => void remove([...selected])}
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Trash2 className="h-4 w-4" aria-hidden />
            )}
            Remove<span className="max-sm:hidden"> selected</span>
          </button>
        </div>
      ) : null}

      {confirmClear ? (
        <ConfirmDialog
          title="Clear your wishlist?"
          confirmLabel={
            busy ? 'Clearing…' : `Remove ${formatNumber(total)} card${total === 1 ? '' : 's'}`
          }
          danger
          busy={busy}
          onConfirm={() => void clearAll()}
          onCancel={() => setConfirmClear(false)}
        />
      ) : null}
      {details ? (
        <CardDetailsModal
          card={details}
          owner={null}
          isPro={isPro}
          onClose={() => {
            setDetails(null);
            if (stale) void load(pageIndex);
            setStale(false);
          }}
          onChanged={() => setStale(true)}
          onWishlistChange={(wished) => {
            if (!wished) setStale(true);
          }}
          neighbours={cardNeighbours(
            cards.filter((row) => row.playable !== false).map(toDisplayCardFromWishlist),
            (card) => card.wikiTitle === details.wikiTitle,
            setDetails,
          )}
        />
      ) : null}
    </div>
  );
}
