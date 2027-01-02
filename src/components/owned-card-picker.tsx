'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpDown, Check, Loader2, Search } from 'lucide-react';
import { cn } from '@/lib/cn';
import { getCollection, errorMessage, type CollectionCard } from '@/lib/api-client';
import { withNextPage } from '@/lib/next-page';
import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { useSearchSort } from '@/lib/use-search-sort';
import {
  CardGridSizeControl,
  cardContentSize,
  cardGridClassName,
  useCardGridSize,
} from './card-grid-size';
import { ModalShell } from './modal-shell';
import { RarityFilters } from './rarity-filters';
import { SelectMenu, type SelectMenuOption } from './select-menu';
import { WikiCard } from './wiki-card';

const PAGE_SIZE = 60;
/** Copies per request where copies of one card share a tile. */
const STACKED_PAGE_SIZE = 200;
/** One "Load more" brings at least this many new tiles, while there are any. */
const MIN_NEW_TILES = 12;
/** Requests one "Load more" may take to find them. */
const MAX_PAGES_PER_LOAD = 10;
const CONTROL =
  'min-h-11 rounded-xl border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body placeholder:text-ink-muted focus:border-emerald-400 focus:outline-none focus:ring-1 focus:ring-emerald-400';
const EMPTY_IDS: ReadonlySet<string> = new Set();
const RARE_OR_HIGHER: RarityTier[] = ['RARE', 'SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY'];
type SortKey = 'rarity' | 'name' | 'date-added' | 'attack' | 'defense';
const SORT_OPTIONS: SelectMenuOption<SortKey>[] = [
  { value: 'rarity', label: 'Rarity' },
  { value: 'name', label: 'Name' },
  { value: 'date-added', label: 'Recently added', shortLabel: 'Recent' },
];
/** A deck is built on its cards' numbers. */
const BATTLE_SORT_OPTIONS: SelectMenuOption<SortKey>[] = [
  ...SORT_OPTIONS,
  { value: 'attack', label: 'Attack' },
  { value: 'defense', label: 'Defense' },
];

/**
 * The API ORs `rarity` and `rarities` together, so a chosen tier is sent
 * alone: sending the Rare+ list with it would bring every Rare+ card back.
 */
function rarityQuery(rarity: RarityTier | '', rareOrHigher: boolean) {
  if (rarity) return { rarity, rarities: undefined };
  return { rarity: null, rarities: rareOrHigher ? RARE_OR_HIGHER : undefined };
}

/**
 * Collapse copies of the same card into one entry. The entry shows the copy
 * that `rank` scores highest (the first one on a tie), so a chosen or free
 * copy stands for its article rather than a locked one.
 */
function stackCopies(
  cards: CollectionCard[],
  rank: (card: CollectionCard) => number = () => 0,
): { card: CollectionCard; count: number }[] {
  const stacks = new Map<string, { card: CollectionCard; count: number }>();
  for (const card of cards) {
    const key = card.id || card.userCardId;
    const stack = stacks.get(key);
    if (!stack) stacks.set(key, { card, count: 1 });
    else {
      stack.count += 1;
      if (rank(card) > rank(stack.card)) stack.card = card;
    }
  }
  return [...stacks.values()];
}

/**
 * Shared, paginated inventory picker for showcase slots, auction listings and
 * battle decks. With `selectedIds` it picks several cards: each tap ticks or
 * unticks a card, and `footer` holds the confirm button.
 */
export function OwnedCardPicker({
  onClose,
  onSelect,
  onClear,
  clearLabel = 'Clear this slot',
  busy = false,
  forSale = false,
  excludedIds = EMPTY_IDS,
  battle = false,
  byArticle = false,
  rareOrHigher = false,
  title = 'Choose a card',
  selectedIds,
  selectionFull = false,
  unavailableReason,
  footer,
  emptyMessage,
}: {
  onClose: () => void;
  onSelect: (card: CollectionCard) => void;
  onClear?: () => void;
  clearLabel?: string;
  busy?: boolean;
  forSale?: boolean;
  excludedIds?: ReadonlySet<string>;
  battle?: boolean;
  /** For a photo or a cover any copy will do: one tile an article, without a count. */
  byArticle?: boolean;
  rareOrHigher?: boolean;
  title?: string;
  /** Copies ticked in a several-card pick. */
  selectedIds?: ReadonlySet<string>;
  /** Every pick is made: unticked cards fade, though a tap still reaches `onSelect`. */
  selectionFull?: boolean;
  /** Why a copy cannot be chosen right now (shown on its tile), or null. */
  unavailableReason?: (card: CollectionCard) => string | null;
  footer?: ReactNode;
  /** Shown instead of the usual empty line when no search or filter is set. */
  emptyMessage?: ReactNode;
}) {
  const [search, setSearch] = useState('');
  const query = useDebouncedValue(search);
  const [rarity, setRarity] = useState<RarityTier | ''>('');
  const [filter, setFilter] = useState('');
  const [listSort, setListSort] = useState<SortKey>('rarity');
  const { sort, setSort, bestOption } = useSearchSort(query, listSort, setListSort);
  const [cards, setCards] = useState<CollectionCard[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [gridSize, setGridSize] = useCardGridSize();
  const generation = useRef(0);
  const stacked = forSale || battle || byArticle;
  const pageSize = stacked ? STACKED_PAGE_SIZE : PAGE_SIZE;
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const id = ++generation.current;
    setCards([]);
    setOffset(0);
    setHasMore(false);
    setLoading(true);
    setError(null);
    void getCollection({
      q: query,
      ...rarityQuery(rarity, rareOrHigher),
      favoritesOnly: filter === 'favorites',
      duplicatesOnly: filter === 'duplicates',
      tag: filter.startsWith('tag:') ? filter.slice(4) : null,
      sort,
      limit: pageSize,
      offset: 0,
    })
      .then((result) => {
        if (generation.current !== id) return;
        setCards(result.cards);
        setTags(result.userTags ?? []);
        setOffset(result.cards.length);
        setHasMore(result.cards.length < (result.filteredCount ?? result.totalCount));
      })
      .catch((cause) => {
        if (generation.current === id) setError(errorMessage(cause, 'Could not load your cards.'));
      })
      .finally(() => {
        if (generation.current === id) setLoading(false);
      });
    return () => {
      generation.current = id + 1;
    };
  }, [query, rarity, filter, sort, retry, rareOrHigher, pageSize]);

  function offered(card: CollectionCard): boolean {
    return (
      !excludedIds.has(card.userCardId) &&
      (!battle || !card.inAuction) &&
      (!rareOrHigher || RARE_OR_HIGHER.includes(card.rarity)) &&
      (!rarity || card.rarity === rarity) &&
      (!forSale || (!card.inAuction && !card.isFavorite))
    );
  }

  async function loadMore() {
    if (loading) return;
    const id = generation.current;
    setLoading(true);
    setError(null);
    try {
      const tiles = new Set(cards.filter(offered).map((card) => card.id));
      const before = tiles.size;
      const added: CollectionCard[] = [];
      let more = true;
      // Hundreds of copies of one card fill whole pages: read on until new tiles show.
      for (let page = 0; more && page < MAX_PAGES_PER_LOAD; page += 1) {
        const from = offset + added.length;
        const result = await getCollection({
          q: query,
          ...rarityQuery(rarity, rareOrHigher),
          favoritesOnly: filter === 'favorites',
          duplicatesOnly: filter === 'duplicates',
          tag: filter.startsWith('tag:') ? filter.slice(4) : null,
          sort,
          limit: page === 0 ? pageSize : 500,
          offset: from,
          facets: false,
        });
        if (generation.current !== id) return;
        added.push(...result.cards);
        more =
          result.cards.length > 0 &&
          from + result.cards.length < (result.filteredCount ?? result.totalCount);
        for (const card of result.cards) if (offered(card)) tiles.add(card.id);
        if (!stacked || tiles.size - before >= MIN_NEW_TILES) break;
      }
      setCards((current) => withNextPage(current, added, (card) => card.userCardId));
      setOffset(offset + added.length);
      setHasMore(more);
    } catch (cause) {
      if (generation.current === id) setError(errorMessage(cause, 'Could not load more cards.'));
    } finally {
      if (generation.current === id) setLoading(false);
    }
  }

  const visible = cards.filter(offered);
  // Selling and battles: identical copies collapse into one tile with a
  // count. Selling lists the first free copy; a battle deck plays one copy of
  // an article, the chosen one if any, else a free one.
  const rank = (card: CollectionCard) =>
    selectedIds?.has(card.userCardId) ? 2 : unavailableReason?.(card) ? 0 : 1;
  const stacks = stacked ? stackCopies(visible, rank) : visible.map((card) => ({ card, count: 1 }));
  const filtered = Boolean(query || rarity || filter);
  return (
    <ModalShell
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
      className="flex max-h-[92dvh] max-w-7xl flex-col overflow-hidden"
    >
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-[1_1_16rem] max-sm:basis-36">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            aria-hidden
          />
          <input
            type="search"
            aria-label="Search your cards"
            placeholder="Search cards…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className={`${CONTROL} w-full !pl-9`}
          />
        </div>
        {/* On a phone: search and card size, then the rarities, then filter and sort. */}
        <div className="max-sm:order-2 max-sm:w-full sm:order-last sm:basis-full">
          <RarityFilters
            shortOnPhones
            selected={new Set(rarity ? [rarity] : [])}
            onToggle={(tier) => setRarity(rarity === tier ? '' : tier)}
            onClear={() => setRarity('')}
            tiers={rareOrHigher ? RARE_OR_HIGHER : RARITY_TIERS}
          />
        </div>
        <div className="flex flex-wrap gap-2 max-sm:order-3 max-sm:w-full max-sm:flex-nowrap">
          <SelectMenu
            label="Filter cards"
            value={filter}
            onChange={setFilter}
            className="min-w-0 max-sm:flex-1 sm:max-w-[11rem]"
            options={[
              { value: '', label: 'All cards', shortLabel: 'All' },
              // A favorite is never offered for sale; a second copy is what most players sell.
              forSale
                ? { value: 'duplicates', label: 'Duplicates' }
                : { value: 'favorites', label: 'Favorites' },
              ...tags.map((tag) => ({ value: 'tag:' + tag, label: tag })),
            ]}
          />
          <SelectMenu
            label="Sort cards"
            value={sort}
            onChange={setSort}
            icon={ArrowUpDown}
            className="min-w-0 max-sm:flex-1"
            options={[...bestOption, ...(battle ? BATTLE_SORT_OPTIONS : SORT_OPTIONS)]}
          />
        </div>
        <CardGridSizeControl size={gridSize} onChange={setGridSize} />
      </div>
      {forSale ? (
        <p className="text-sm text-ink-muted">
          Favorites and cards already listed are hidden. Cards locked in a battle cannot be listed.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}{' '}
          <button
            className="underline"
            onClick={() => {
              if (cards.length) void loadMore();
              else setRetry((n) => n + 1);
            }}
          >
            Try again
          </button>
        </p>
      ) : null}
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1"
        aria-busy={loading || busy}
      >
        <ul className={cardGridClassName(gridSize)}>
          {stacks.map(({ card, count: loaded }) => {
            // The pile may go on past the pages read so far.
            const count = loaded > 1 ? Math.max(loaded, card.ownedCopyCount ?? 0) : loaded;
            const selected = selectedIds?.has(card.userCardId) ?? false;
            const reason = unavailableReason?.(card) ?? null;
            const faded = Boolean(reason) || (selectionFull && !selected);
            return (
              <li
                key={card.userCardId}
                className={cn(
                  'relative min-w-0 rounded-2xl transition-opacity',
                  selected && 'ring-2 ring-emerald-400 ring-offset-2 ring-offset-surface-raised',
                  faded && 'opacity-40',
                )}
              >
                <WikiCard
                  card={card}
                  action={null}
                  size={cardContentSize(gridSize)}
                  gridDensity={gridSize}
                  onSelect={busy || reason ? undefined : () => onSelect(card)}
                  selectLabel={
                    selectedIds
                      ? `${selected ? 'Untick' : 'Tick'} ${card.displayTitle}`
                      : `Choose ${card.displayTitle}`
                  }
                />
                {selected ? (
                  <span
                    data-testid="selected-check"
                    aria-hidden
                    className="pointer-events-none absolute right-1.5 top-1.5 z-30 grid h-7 w-7 place-items-center rounded-full bg-emerald-500 text-white shadow ring-2 ring-white/80 dark:ring-black/50"
                  >
                    <Check className="h-4 w-4" strokeWidth={3} />
                  </span>
                ) : null}
                {reason ? (
                  <span className="pointer-events-none absolute inset-x-0 top-1/2 z-30 mx-auto w-max -translate-y-1/2 rounded-full bg-slate-950/85 px-3 py-1 text-xs font-semibold text-white shadow">
                    {reason}
                  </span>
                ) : null}
                {count > 1 && !byArticle ? (
                  <span
                    data-testid="copy-count"
                    title={`You own ${count} copies`}
                    className={cn(
                      'pointer-events-none absolute top-1.5 z-30 grid min-w-6 place-items-center rounded-full bg-emerald-400 px-1.5 text-[11px] font-extrabold tabular-nums leading-6 text-slate-950 shadow ring-2 ring-black/40',
                      selectedIds ? 'left-1.5' : 'right-1.5',
                    )}
                  >
                    {count}
                  </span>
                ) : null}
                {card.tags.length ? (
                  <p className="mt-1 truncate text-xs text-ink-muted">{card.tags.join(' · ')}</p>
                ) : null}
              </li>
            );
          })}
        </ul>
        {!loading && !error && visible.length === 0 ? (
          !filtered ? (
            <div className="py-10 text-center text-sm text-ink-muted">
              {emptyMessage ?? (
                <>
                  <p>
                    {rareOrHigher ? 'You have no Rare or higher card yet.' : 'No cards to choose.'}
                  </p>
                  <Link href="/pack" className="btn-primary mt-3 inline-flex">
                    Open a pack
                  </Link>
                </>
              )}
            </div>
          ) : (
            <p className="py-10 text-center text-sm text-ink-muted">
              No matching cards. Try another search or filter.
            </p>
          )
        ) : null}
        {loading ? (
          <div className="flex justify-center p-6">
            <Loader2 className="h-5 w-5 animate-spin" aria-label="Loading cards" />
          </div>
        ) : null}
        {hasMore ? (
          <div className="flex justify-center pt-4">
            <button
              className="btn-ghost"
              disabled={loading || busy}
              onClick={() => void loadMore()}
            >
              Load more cards
            </button>
          </div>
        ) : null}
      </div>
      {onClear ? (
        <button className="btn-ghost self-start" disabled={busy} onClick={onClear}>
          {clearLabel}
        </button>
      ) : null}
      {busy ? (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">
          Saving…
        </p>
      ) : null}
      {footer}
    </ModalShell>
  );
}
