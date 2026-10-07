'use client';

/**
 * components/collection-view.tsx
 * ---------------------------------------------------------------------------
 * The signed-in player's inventory, read from `GET /api/collection`.
 *
 * ## Why this is a client component
 *
 * The inventory is behind a session cookie and changes on every purchase, so
 * there is nothing for a crawler to index and nothing useful to prerender. A
 * client fetch also means buying a pack and then navigating here shows the new
 * cards without a manual refresh.
 *
 * The trade-off is losing the previous server-rendered, no-JavaScript form.
 * That is an acceptable loss for an authenticated screen.
 *
 * ## Filtering is done by the server
 *
 * The endpoint already implements rarity, text search and favourites-only, so
 * the filters here are sent as query parameters rather than reimplemented in
 * the browser. That keeps one source of truth for the query, and means the
 * collection stays correct if it grows past what the client would hold. Search
 * is debounced so typing does not fire a request per keystroke.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { BookMarked, Coins, Loader2, LogIn, PackageOpen, Search, Star, X } from 'lucide-react';

import { getCollection, errorMessage, ApiError, type CollectionResponse } from '@/lib/api-client';
import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { RARITY_CHIP, RARITY_TEXT } from '@/lib/rarity-styles';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { WikiCard } from './wiki-card';

/** Milliseconds to wait after the last keystroke before querying. */
const SEARCH_DEBOUNCE_MS = 300;

const PAGE_LIMIT = 60;

export function CollectionView() {
  const { data: session, status } = useSession();
  const { coins, setCoins } = usePlayer();

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [rarity, setRarity] = useState<RarityTier | null>(null);
  const [favoritesOnly, setFavoritesOnly] = useState(false);

  const [data, setData] = useState<CollectionResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSignedIn = Boolean(session?.user);

  // Debounce the search box so a request is not fired per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  // Guards against a slow earlier response overwriting a newer one.
  const requestId = useRef(0);

  const load = useCallback(async () => {
    if (!isSignedIn) {
      setData(null);
      return;
    }

    const id = ++requestId.current;
    setIsLoading(true);
    setError(null);

    try {
      const payload = await getCollection({
        q: debouncedSearch,
        rarity,
        favoritesOnly,
        limit: PAGE_LIMIT,
      });

      if (id !== requestId.current) return; // a newer request won

      setData(payload);
      // Keep the navbar balance in step with what the server just reported.
      setCoins(payload.coins);
    } catch (cause) {
      if (id !== requestId.current) return;
      // A lapsed session is a normal state, not an error banner.
      if (cause instanceof ApiError && cause.status === 401) {
        setData(null);
        return;
      }
      setError(errorMessage(cause, 'Could not load your collection.'));
    } finally {
      if (id === requestId.current) setIsLoading(false);
    }
  }, [debouncedSearch, favoritesOnly, isSignedIn, rarity, setCoins]);

  useEffect(() => {
    void load();
  }, [load]);

  const hasFilters = Boolean(search || rarity || favoritesOnly);

  const clearFilters = useCallback(() => {
    setSearch('');
    setRarity(null);
    setFavoritesOnly(false);
  }, []);

  const cards = data?.cards ?? [];
  const ownedCount = data?.totalCount ?? 0;

  // ------------------------------------------------------------- signed out
  if (status === 'loading') {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <BookMarked className="h-10 w-10 text-slate-600" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-white">Sign in to see your collection</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">
            Your collection, coins and trading history live on your account.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/login?callbackUrl=/collection" className="btn-primary">
            <LogIn className="h-4 w-4" aria-hidden />
            Sign in
          </Link>
          <Link href="/register" className="btn-ghost">
            Create an account
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* ------------------------------------------------------------ Summary */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-slate-400">
          {ownedCount > 0 ? (
            <>
              <span className="font-mono tabular-nums text-white">{formatNumber(ownedCount)}</span>{' '}
              card{ownedCount === 1 ? '' : 's'} collected
            </>
          ) : (
            'Nothing collected yet'
          )}
        </p>

        <div className="flex items-center gap-3 text-sm">
          <span className="flex items-center gap-1.5 text-slate-400">
            <Coins className="h-4 w-4 text-amber-400" aria-hidden />
            <span className="font-mono tabular-nums text-white">
              {coins === null ? '—' : formatNumber(coins)}
            </span>
            <span className="text-xs text-slate-500">coins</span>
          </span>
          <Link href="/pack" className="btn-ghost">
            <PackageOpen className="h-4 w-4" aria-hidden />
            Open a pack
          </Link>
        </div>
      </div>

      {/* ------------------------------------------------------------ Filters */}
      <div className="panel space-y-4 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[14rem] flex-1">
            <label
              htmlFor="collection-search"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
            >
              Search
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                aria-hidden
              />
              <input
                id="collection-search"
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Article title…"
                className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="collection-rarity"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
            >
              Rarity
            </label>
            <select
              id="collection-rarity"
              value={rarity ?? ''}
              onChange={(event) => {
                const next = event.target.value;
                setRarity(next ? (next as RarityTier) : null);
              }}
              className="rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="">All rarities</option>
              {RARITY_TIERS.map((tier) => (
                <option key={tier} value={tier}>
                  {RARITY_LABELS[tier]}
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-center gap-2 pb-2 text-sm text-slate-300">
            <input
              type="checkbox"
              checked={favoritesOnly}
              onChange={(event) => setFavoritesOnly(event.target.checked)}
              className="h-4 w-4 rounded border-surface-border bg-surface-sunken text-blue-500"
            />
            <Star className="h-3.5 w-3.5 text-amber-400" aria-hidden />
            Favourites only
          </label>

          {hasFilters ? (
            <button type="button" onClick={clearFilters} className="btn-ghost pb-0.5">
              <X className="h-4 w-4" aria-hidden />
              Clear
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-2">
          <FilterChip
            onClick={() => setRarity(null)}
            active={!rarity && !favoritesOnly}
            label="All"
          />
          {RARITY_TIERS.map((tier) => (
            <FilterChip
              key={tier}
              onClick={() => setRarity(tier)}
              active={rarity === tier}
              label={RARITY_LABELS[tier]}
              tier={tier}
            />
          ))}
        </div>
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
        >
          {error}
        </p>
      ) : null}

      {/* --------------------------------------------------------------- Grid */}
      {isLoading && cards.length === 0 ? (
        <div className="panel flex h-48 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
          <span className="sr-only">Loading your collection</span>
        </div>
      ) : cards.length > 0 ? (
        <>
          <ul
            className={cn(
              'grid grid-cols-1 gap-4 transition-opacity sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4',
              // Dim rather than unmount while refetching, so the grid does not
              // collapse and reflow on every keystroke.
              isLoading && 'opacity-60',
            )}
          >
            {cards.map((card) => (
              <li key={card.id}>
                <WikiCard card={card} />
              </li>
            ))}
          </ul>

          <p className="text-center text-xs text-slate-500">
            Showing {formatNumber(cards.length)} of {formatNumber(ownedCount)} collected
            {ownedCount > PAGE_LIMIT ? ` (limited to ${PAGE_LIMIT} per page)` : ''}.
          </p>
        </>
      ) : (
        <EmptyState hasFilters={hasFilters} onClear={clearFilters} ownedCount={ownedCount} />
      )}
    </div>
  );
}

function EmptyState({
  hasFilters,
  onClear,
  ownedCount,
}: {
  hasFilters: boolean;
  onClear: () => void;
  ownedCount: number;
}) {
  // With no filters and a non-zero total the grid would not be empty, so this
  // branch is only reachable when the filters exclude everything.
  if (hasFilters) {
    return (
      <div className="panel flex flex-col items-center gap-3 px-6 py-16 text-center">
        <h2 className="text-lg font-semibold text-white">Nothing matches those filters</h2>
        <p className="max-w-md text-sm text-slate-400">
          {ownedCount > 0
            ? `You have ${formatNumber(ownedCount)} cards, but none match. Try a different search term or widen the rarity filter.`
            : 'Try a different search term or widen the rarity filter.'}
        </p>
        <button type="button" onClick={onClear} className="btn-ghost mt-1">
          <X className="h-4 w-4" aria-hidden />
          Clear filters
        </button>
      </div>
    );
  }

  return (
    <div className="panel flex flex-col items-center gap-3 px-6 py-16 text-center">
      <BookMarked className="h-9 w-9 text-slate-600" aria-hidden />
      <h2 className="text-lg font-semibold text-white">Your collection is empty</h2>
      <p className="max-w-md text-sm text-slate-400">
        Open your first booster pack. Every card is a real English Wikipedia article, measured for
        rarity, attack and defence.
      </p>
      <Link href="/pack" className="btn-primary mt-1">
        <PackageOpen className="h-4 w-4" aria-hidden />
        Open a pack
      </Link>
    </div>
  );
}

function FilterChip({
  onClick,
  active,
  label,
  tier,
}: {
  onClick: () => void;
  active: boolean;
  label: string;
  /** Present on the rarity chips; absent on "All". */
  tier?: RarityTier;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
        active
          ? 'bg-white/10 text-white ring-slate-400'
          : // Colour the chip by tier even when unselected, so the rarity
            // ladder is readable at a glance.
            'bg-surface-raised/60 ring-surface-border hover:text-slate-200',
        !active && tier ? RARITY_CHIP[tier] : undefined,
        !active && tier ? RARITY_TEXT[tier] : undefined,
      )}
    >
      {label}
    </button>
  );
}
