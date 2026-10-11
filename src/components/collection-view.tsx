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
import { BookMarked, Loader2, LogIn, PackageOpen, Pencil, Search, Star, X } from 'lucide-react';

import {
  getCollection,
  errorMessage,
  ApiError,
  setCardTags,
  setFavorite,
  type CollectionCard,
  type CollectionResponse,
} from '@/lib/api-client';
import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { RARITY_CHIP, RARITY_TEXT } from '@/lib/rarity-styles';
import { MAX_TAGS_PER_CARD, stripTagHashes, TAG_MAX_LENGTH } from '@/lib/tags';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { WikiCard } from './wiki-card';
import { CardDetailsModal } from './cards/card-details-modal';
import { TradeUpPanel } from './trade-up-panel';
import { WikicoinIcon } from './wikicoin-icon';
import { EmptyState } from './empty-state';
import { groupCopies } from '@/lib/collection-groups';
import { useDebouncedValue } from '@/lib/use-debounced-value';

const PAGE_LIMIT = 60;

export function CollectionView() {
  const { data: session, status } = useSession();
  const { coins, setCoins } = usePlayer();

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search);
  // Inclusive-OR tier filter: an empty set means "all rarities".
  const [rarities, setRarities] = useState<Set<RarityTier>>(new Set());
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [tag, setTag] = useState<string | null>(null);
  const [collection, setCollection] = useState<string | null>(null);
  const [tagEditor, setTagEditor] = useState<CollectionCard | null>(null);
  const [details, setDetails] = useState<CollectionCard | null>(null);

  const [data, setData] = useState<CollectionResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { notify } = useToast();

  const isSignedIn = Boolean(session?.user);

  // Guards against a slow earlier response overwriting a newer one.
  const requestId = useRef(0);

  const load = useCallback(
    async (nextOffset = 0, append = false) => {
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
          rarities: [...rarities],
          favoritesOnly,
          tag,
          category: collection,
          limit: PAGE_LIMIT,
          offset: nextOffset,
        });

        if (id !== requestId.current) return; // a newer request won

        // Appended pages merge into the loaded copies (stacks regroup below);
        // balance and tag facets ride the latest response either way.
        setData((current) =>
          append && current ? { ...payload, cards: [...current.cards, ...payload.cards] } : payload,
        );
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
    },
    [debouncedSearch, favoritesOnly, isSignedIn, rarities, setCoins, tag, collection],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Keep the tag filter valid: a retag can orphan the selected value.
  const userTags = data?.userTags ?? [];
  useEffect(() => {
    if (tag !== null && !userTags.includes(tag)) setTag(null);
    // Runs only when the tag list itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.userTags]);

  // Same orphan guard for the collection filter.
  const userCollections = data?.userCollections ?? [];
  useEffect(() => {
    if (collection !== null && !userCollections.includes(collection)) setCollection(null);
    // Runs only when the collection list itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.userCollections]);

  const hasFilters = Boolean(search || rarities.size > 0 || favoritesOnly || tag || collection);

  const clearFilters = useCallback(() => {
    setSearch('');
    setRarities(new Set());
    setFavoritesOnly(false);
    setTag(null);
    setCollection(null);
  }, []);

  const toggleRarity = useCallback((tier: RarityTier) => {
    setRarities((current) => {
      const next = new Set(current);
      if (next.has(tier)) next.delete(tier);
      else next.add(tier);
      return next;
    });
  }, []);

  async function toggleFavorite(card: CollectionCard) {
    const next = !card.isFavorite;
    // Optimistic: flip the star now, reconcile on the next load.
    setData((current) =>
      current
        ? {
            ...current,
            cards: current.cards.map((entry) =>
              entry.userCardId === card.userCardId ? { ...entry, isFavorite: next } : entry,
            ),
          }
        : current,
    );
    try {
      await setFavorite(card.userCardId, next);
    } catch (cause) {
      const message = errorMessage(cause, 'Could not update the favourite.');
      setError(message);
      notify(message);
      void load();
    }
  }

  const cards = data?.cards ?? [];
  const ownedCount = data?.totalCount ?? 0;
  // Duplicate copies stack per card + treatment; variants stay separate.
  // Computed inline over the loaded page(s): `cards` is a fresh array per
  // render, so memoising on it would never hit.
  const stacks = groupCopies(cards, {
    cardId: (card) => card.id,
    variant: (card) => card.variant,
    inAuction: (card) => card.inAuction,
  });
  const stackCopies = stacks.reduce((sum, stack) => sum + stack.copies.length, 0);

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
            Your collection, wikicoins and trading history live on your account.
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
            <WikicoinIcon />
            <span className="font-mono tabular-nums text-white">
              {coins === null ? '-' : formatNumber(coins)}
            </span>
            <span className="text-xs text-slate-500">wikicoins</span>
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
                placeholder="Title or article text…"
                className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setFavoritesOnly((value) => !value)}
            aria-pressed={favoritesOnly}
            aria-label="Show favorites only"
            title={favoritesOnly ? 'Showing favorites only' : 'Show favorites only'}
            className={cn(
              'mb-0.5 rounded-lg border p-2 transition-colors',
              favoritesOnly
                ? 'border-amber-400/50 bg-amber-400/10 text-amber-300'
                : 'border-surface-border bg-surface-sunken text-slate-500 hover:text-slate-300',
            )}
          >
            <Star className="h-4 w-4" aria-hidden fill={favoritesOnly ? 'currentColor' : 'none'} />
          </button>

          {userTags.length > 0 ? (
            <div>
              <label
                htmlFor="collection-tag"
                className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
              >
                Tag
              </label>
              <select
                id="collection-tag"
                value={tag ?? ''}
                onChange={(event) => setTag(event.target.value || null)}
                className="rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="">All tags</option>
                {userTags.map((entry) => (
                  <option key={entry} value={entry}>
                    #{stripTagHashes(entry)}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {userCollections.length > 0 ? (
            <div>
              <label
                htmlFor="collection-collection"
                className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
              >
                Collection
              </label>
              <select
                id="collection-collection"
                value={collection ?? ''}
                onChange={(event) => setCollection(event.target.value || null)}
                className="rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="">All collections</option>
                {userCollections.map((entry) => (
                  <option key={entry} value={entry}>
                    {entry}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {hasFilters ? (
            <button type="button" onClick={clearFilters} className="btn-ghost pb-0.5">
              <X className="h-4 w-4" aria-hidden />
              Clear
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Rarity filter">
          <FilterChip
            onClick={() => setRarities(new Set())}
            active={rarities.size === 0}
            label="All"
          />
          {RARITY_TIERS.map((tier) => (
            <FilterChip
              key={tier}
              onClick={() => toggleRarity(tier)}
              active={rarities.has(tier)}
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
            {stacks.map((stack) => {
              const card = stack.representative;
              return (
                <li key={stack.key} className="relative">
                  <WikiCard
                    card={card}
                    onSelect={() => setDetails(card)}
                    action={
                      <button
                        type="button"
                        onClick={() => void toggleFavorite(card)}
                        aria-pressed={card.isFavorite}
                        aria-label={
                          card.isFavorite
                            ? `Unfavorite ${card.displayTitle}`
                            : `Favorite ${card.displayTitle}`
                        }
                        title={card.isFavorite ? 'Remove favorite' : 'Mark as favorite'}
                        className="rounded-md bg-white/70 p-1 shadow-sm backdrop-blur-sm transition-colors hover:text-amber-500"
                      >
                        <Star
                          className={cn(
                            'h-4 w-4',
                            card.isFavorite ? 'text-amber-500' : 'text-slate-900/30',
                          )}
                          aria-hidden
                          fill={card.isFavorite ? 'currentColor' : 'none'}
                        />
                      </button>
                    }
                  />
                  {stack.copies.length > 1 ? (
                    <span
                      aria-label={`${stack.copies.length} copies`}
                      title={`${stack.copies.length} copies - variants stack separately`}
                      className="absolute bottom-14 right-2 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white ring-1 ring-white/30"
                    >
                      ×{stack.copies.length}
                    </span>
                  ) : null}
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 px-0.5">
                    {card.tags.map((entry) => (
                      <span
                        key={entry}
                        className="rounded-full bg-surface-raised px-2 py-0.5 text-[11px] text-slate-300 ring-1 ring-inset ring-surface-border"
                      >
                        #{stripTagHashes(entry)}
                      </span>
                    ))}
                    <button
                      type="button"
                      onClick={() => setTagEditor(card)}
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-slate-500 ring-1 ring-inset ring-surface-border transition-colors hover:text-slate-200"
                      aria-label={`Edit tags for ${card.displayTitle}`}
                    >
                      <Pencil className="h-3 w-3" aria-hidden />
                      Tags
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>

          <p className="text-center text-xs text-slate-500">
            Showing {formatNumber(stacks.length)} stack{stacks.length === 1 ? '' : 's'} (
            {formatNumber(stackCopies)} {stackCopies === 1 ? 'copy' : 'copies'}) of{' '}
            {formatNumber(ownedCount)} collected.
          </p>
          {cards.length < ownedCount ? (
            <div className="text-center">
              <button
                type="button"
                onClick={() => void load(cards.length, true)}
                disabled={isLoading}
                className="btn-ghost"
              >
                {isLoading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                Show more ({formatNumber(ownedCount - cards.length)} remaining)
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <CollectionEmptyState
          hasFilters={hasFilters}
          onClear={clearFilters}
          ownedCount={ownedCount}
        />
      )}

      {tagEditor ? (
        <TagEditorModal
          card={tagEditor}
          onClose={() => setTagEditor(null)}
          onSaved={() => {
            setTagEditor(null);
            void load();
          }}
        />
      ) : null}

      <TradeUpPanel onCrafted={() => void load()} />

      {details ? (
        <CardDetailsModal
          card={details}
          owner={{
            userCardId: details.userCardId,
            inAuction: details.inAuction,
            isFavorite: details.isFavorite,
          }}
          isPro={data?.isPro ?? false}
          notify={notify}
          onClose={() => setDetails(null)}
          onChanged={() => void load()}
        />
      ) : null}
    </div>
  );
}

function CollectionEmptyState({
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
      <EmptyState
        title="Nothing matches those filters"
        description={
          ownedCount > 0
            ? `You have ${formatNumber(ownedCount)} cards, but none match. Try a different search term or widen the rarity filter.`
            : 'Try a different search term or widen the rarity filter.'
        }
        action={
          <button type="button" onClick={onClear} className="btn-ghost mt-1">
            <X className="h-4 w-4" aria-hidden />
            Clear filters
          </button>
        }
      />
    );
  }

  return (
    <EmptyState
      icon={<BookMarked className="h-9 w-9 text-slate-600" aria-hidden />}
      title="Your collection is empty"
      description="Open your first booster pack. Every card is a real English Wikipedia article, measured for rarity, attack and defense."
      action={
        <Link href="/pack" className="btn-primary mt-1">
          <PackageOpen className="h-4 w-4" aria-hidden />
          Open a pack
        </Link>
      }
    />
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

function TagEditorModal({
  card,
  onClose,
  onSaved,
}: {
  card: CollectionCard;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState(card.tags.join(', '));
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { notify } = useToast();

  // Live counter, cleaned exactly like the server parses: hashes stripped,
  // blanks dropped, case-insensitive dedupe. What you see is what stores.
  const enteredTags = draft
    .split(',')
    .map((entry) => stripTagHashes(entry.trim()).trim().replace(/\s+/g, ' '))
    .filter((entry) => entry.length > 0);
  const enteredCount = new Set(enteredTags.map((entry) => entry.toLowerCase())).size;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setIsSaving(true);
    setFeedback(null);
    try {
      const tags = draft
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      const saved = await setCardTags(card.userCardId, tags);
      // Adopt the server-normalised set so the UI shows exactly what stored.
      setDraft(saved.tags.join(', '));
      notify('Tags saved.', 'success');
      onSaved();
    } catch (cause) {
      const message = errorMessage(cause, 'Could not save the tags.');
      setFeedback(message);
      notify(message);
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Edit tags for ${card.displayTitle}`}
        className="panel w-full max-w-md space-y-4 p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="truncate text-base font-semibold text-white">
            Tags · {card.displayTitle}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-surface-raised hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <form onSubmit={save} className="space-y-3">
          <div>
            <label
              htmlFor="card-tags"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
            >
              Comma-separated tags (max 10, 24 chars each)
            </label>
            <input
              id="card-tags"
              type="text"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="trade-bait, deck fire"
              maxLength={10 * (TAG_MAX_LENGTH + 2)}
              className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            <p
              className="mt-1 text-right font-mono text-[11px] tabular-nums text-slate-500"
              aria-live="polite"
            >
              {enteredCount}/{MAX_TAGS_PER_CARD} tags
            </p>
          </div>
          {feedback ? (
            <p
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
            >
              {feedback}
            </p>
          ) : null}
          <button type="submit" disabled={isSaving} className="btn-primary w-full">
            {isSaving ? 'Saving…' : 'Save tags'}
          </button>
        </form>
      </div>
    </div>
  );
}
