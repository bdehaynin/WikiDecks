'use client';

/**
 * components/trade-proposal-modal.tsx
 * ---------------------------------------------------------------------------
 * Two-tab offer editor: pick from your inventory ("My cards", optionally
 * adding wikicoins) and from the partner's public inventory ("{partner}'s
 * cards", optionally requesting wikicoins), then send. The header carries
 * the live balance summary; the footer cancels or sends.
 *
 * Used by the trades hub (after a username lookup), by the guild roster,
 * and - pre-filled with swapped roles - by the counter-offer flow on a
 * pending incoming trade.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, Loader2, Search, X } from 'lucide-react';

import {
  ApiError,
  answerLost,
  counterTrade,
  createTrade,
  errorMessage,
  getCollection,
  getPublicInventory,
  toDisplayCardFromInventory,
  type CollectionCard,
  type PublicInventoryCard,
  type TradeOutcome,
} from '@/lib/api-client';
import type { DisplayCard } from '@/lib/card-types';
import type { RarityTier } from '@/lib/scoring';
import { copyTags } from '@/lib/collection-groups';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { TRADE_NOTE_MAX_LENGTH, tradeNotePresets } from '@/lib/trades';
import { RARITY_COLORS } from '@/lib/rarity-styles';
import { cn } from '@/lib/cn';
import { moveWithArrows } from '@/components/keyboard-groups';
import { RarityFilters } from './rarity-filters';
import { SECTION_TABS, sectionTab } from './section-tabs';
import { SelectMenu, type SelectMenuOption } from './select-menu';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { useSearchSort } from '@/lib/use-search-sort';

import { useToast } from './toast-provider';
import { usePlayer } from './player-provider';
import { CardPickGrid } from './card-pick-grid';
import { CardGridSizeControl, useCardGridSize } from './card-grid-size';
import { useDialogControls } from './use-dialog-controls';
import { TradeValueCheck } from './trade-value-check';
import { WikicoinIcon } from './wikicoin-icon';

export interface CounterPrefill {
  /** Original pending trade being answered. */
  tradeId: string;
  /** Cards I give in the counter (my new offer). */
  myCardIds: string[];
  /** Cards I request from the partner in the counter. */
  theirCardIds: string[];
  /** Wikicoins I add in the counter. */
  myCoins: number;
  /** Wikicoins I request in the counter. */
  theirCoins: number;
}

function faceOf(card: CollectionCard | PublicInventoryCard): DisplayCard {
  // Collection rows already carry the card face flat; inventory rows nest
  // it under `.card`. Both expose the owned-copy id for pinning the proposal.
  if ('card' in card) return toDisplayCardFromInventory(card);
  return card;
}

interface Entry {
  userCardId: string;
  displayTitle: string;
  /** `#n` tag when the same card appears more than once in its list. */
  copyTag: string | null;
  rarity: RarityTier;
  face: DisplayCard;
  lockLabel: string | null;
  wishLabel: string | null;
}

type TradeSort = 'date-added' | 'rarity' | 'name';
/** A narrow phone has room for the order's name only. */
function SortIcon({ className }: { className?: string }) {
  return <ArrowUpDown className={cn(className, 'max-sm:hidden')} aria-hidden />;
}
const SORT_OPTIONS: SelectMenuOption<TradeSort>[] = [
  { value: 'date-added', label: 'Recently added', shortLabel: 'Recent' },
  { value: 'rarity', label: 'Rarity' },
  { value: 'name', label: 'Name' },
];

const THEIR_WISHLIST = 'On their wishlist';
const MY_WISHLIST = 'On my wishlist';

const LOAD_FAILED = 'Could not load inventories. Close and try again.';

/** Locks that make a copy impossible to trade. A pending trade is not one of them. */
const TRADE_LOCK_LABELS: Record<string, string> = {
  Favorite: 'Favorite',
  Auction: 'In auction',
  'Active battle': 'In battle',
  'Battle room': 'In battle',
  'Group battle': 'In battle',
};

function tradeLockLabel(card: CollectionCard | PublicInventoryCard): string | null {
  if ('lockReason' in card) {
    return card.lockReason ? (TRADE_LOCK_LABELS[card.lockReason] ?? null) : null;
  }
  return 'tradable' in card && card.tradable === false ? 'Not for trade' : null;
}

function toEntry(
  card: CollectionCard | PublicInventoryCard,
  copyTag: string | null,
  wishLabel: string | null = null,
): Entry {
  const face = faceOf(card);
  return {
    userCardId: card.userCardId,
    displayTitle: face.displayTitle,
    copyTag,
    rarity: face.rarity,
    face,
    lockLabel: tradeLockLabel(card),
    wishLabel,
  };
}

/** What a wishlist asks for leads the newest cards, where an offer usually starts. */
function wishesFirst(entries: Entry[], sort: string): Entry[] {
  if (sort !== 'date-added') return entries;
  const leads = (entry: Entry) => entry.wishLabel !== null && entry.lockLabel === null;
  return [...entries.filter(leads), ...entries.filter((entry) => !leads(entry))];
}

function withoutLocked(selected: Set<string>, entries: readonly Entry[]): Set<string> {
  const locked = entries.filter((entry) => entry.lockLabel && selected.has(entry.userCardId));
  if (locked.length === 0) return selected;
  const next = new Set(selected);
  for (const entry of locked) next.delete(entry.userCardId);
  return next;
}

function parseCoins(raw: string): number | null {
  if (raw.trim() === '') return 0;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) return null;
  return value;
}

/** The cards picked on one side, by name, so they can be checked without scrolling for them. */
function PickedCards({
  label,
  selected,
  seen,
  onRemove,
}: {
  label: string;
  selected: ReadonlySet<string>;
  seen: ReadonlyMap<string, Entry>;
  onRemove: (id: string) => void;
}) {
  if (selected.size === 0) return null;
  const known = [...selected].flatMap((id) => seen.get(id) ?? []);
  const unknown = selected.size - known.length;
  return (
    <div role="group" aria-label={label} className="flex shrink-0 items-center gap-1.5">
      <span className="text-xs text-ink-muted">{label}</span>
      {known.map((entry) => (
        <button
          key={entry.userCardId}
          type="button"
          onClick={() => onRemove(entry.userCardId)}
          aria-label={`Remove ${entry.displayTitle}`}
          className="inline-flex max-w-44 items-center gap-1.5 rounded-full bg-surface-sunken py-1.5 pl-2.5 pr-2 text-xs text-ink-body ring-1 ring-inset ring-surface-border transition-colors hover:text-ink"
        >
          <span
            aria-hidden
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: RARITY_COLORS[entry.rarity].base }}
          />
          <span translate="no" className="truncate">
            {entry.displayTitle}
          </span>
          {entry.copyTag ? <span className="text-ink-muted">{entry.copyTag}</span> : null}
          <X className="h-3 w-3 shrink-0 text-ink-muted" aria-hidden />
        </button>
      ))}
      {unknown > 0 ? (
        <span className="text-xs tabular-nums text-ink-muted">+{formatNumber(unknown)} more</span>
      ) : null}
    </div>
  );
}

export function TradeProposalModal({
  receiverId,
  receiverUsername,
  onClose,
  onCreated,
  counter,
  wanted,
  offered,
  fromWishlist = false,
  firstSide = 'mine',
  above = false,
}: {
  receiverId: string;
  receiverUsername: string;
  onClose: () => void;
  /** `ACCEPTED`/`REJECTED` when the partner answered at once. */
  onCreated: (outcome: TradeOutcome) => void;
  counter?: CounterPrefill;
  /** The partner's card this offer is for, picked before the window opened. */
  wanted?: PublicInventoryCard;
  /** The player's own card this offer starts from, picked the same way. */
  offered?: PublicInventoryCard;
  /** Open on the cards the other one wishes for. */
  fromWishlist?: boolean;
  /** Whose cards show first. */
  firstSide?: 'mine' | 'theirs';
  /** Opened from a card's window, which stays behind it. */
  above?: boolean;
}) {
  const { coins } = usePlayer();
  const [mine, setMine] = useState<Entry[] | null>(null);
  const [theirs, setTheirs] = useState<Entry[] | null>(null);
  const [mineTotal, setMineTotal] = useState(0);
  const [theirsTotal, setTheirsTotal] = useState(0);
  const [selectedMine, setSelectedMine] = useState<Set<string>>(
    new Set(counter?.myCardIds ?? (offered ? [offered.userCardId] : [])),
  );
  const [selectedTheirs, setSelectedTheirs] = useState<Set<string>>(
    new Set(counter?.theirCardIds ?? (wanted ? [wanted.userCardId] : [])),
  );
  // Every card seen so far: a search replaces the lists, but picked cards stay picked.
  const [seen, setSeen] = useState<ReadonlyMap<string, Entry>>(
    () =>
      new Map(
        [wanted, offered].flatMap((card) => (card ? [[card.userCardId, toEntry(card, null)]] : [])),
      ),
  );
  const [tab, setTab] = useState<'mine' | 'theirs'>(firstSide);
  const [cardSize, setCardSize] = useCardGridSize();
  const [search, setSearch] = useState('');
  const [rarity, setRarity] = useState<RarityTier | null>(null);
  const [filter, setFilter] = useState(fromWishlist ? 'wished' : '');
  const [listSort, setListSort] = useState<TradeSort>('date-added');
  const [mineTagOptions, setMineTagOptions] = useState<string[]>([]);
  const [theirTagOptions, setTheirTagOptions] = useState<string[]>([]);
  const [isCoinEditorOpen, setIsCoinEditorOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useDialogControls(panel, () => (isCoinEditorOpen ? setIsCoinEditorOpen(false) : onClose()));
  const [myCoins, setMyCoins] = useState(counter ? String(counter.myCoins) : '');
  const [theirCoins, setTheirCoins] = useState(counter ? String(counter.theirCoins) : '');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const { notify } = useToast();

  const isCounter = counter !== undefined;
  const debouncedSearch = useDebouncedValue(search, 250);
  const { sort, setSort, bestOption } = useSearchSort(debouncedSearch, listSort, setListSort);

  // Counts the lists asked for: an older "Load more" must not add to a newer search.
  const listVersion = useRef(0);

  // Filters are emptied when the side changes, so a filtered list only matters on its own side.
  const shownSide = useRef(tab);
  shownSide.current = tab;

  // Until both sides were read, a filter must not leave one out: the window waits for both.
  const bothRead = useRef(false);

  useEffect(() => {
    let cancelled = false;
    listVersion.current += 1;
    const tag = filter.startsWith('tag:') ? filter.slice(4) : null;
    const missing = filter === 'missing';
    const duplicatesOnly = filter === 'duplicates';
    const wished = filter === 'wished';
    const filtered =
      debouncedSearch.trim() !== '' ||
      rarity !== null ||
      tag !== null ||
      missing ||
      duplicatesOnly ||
      wished;
    const reads = (side: 'mine' | 'theirs') =>
      !filtered || !bothRead.current || shownSide.current === side;

    async function loadMine() {
      const collection = await getCollection({
        q: debouncedSearch,
        rarity: rarity ?? undefined,
        tag,
        duplicatesOnly,
        wishedBy: wished ? receiverId : undefined,
        tradeWith: receiverId,
        sort,
        limit: 200,
      });
      if (cancelled) return;
      const tags = copyTags(
        collection.cards.map((card) => ({ userCardId: card.userCardId, cardId: card.id })),
      );
      const wanted = new Set(collection.wantedIds);
      const entries = collection.cards.map((card) =>
        toEntry(
          card,
          tags.get(card.userCardId) ?? null,
          wanted.has(card.id) ? THEIR_WISHLIST : null,
        ),
      );
      setMine(wishesFirst(entries, sort));
      // A counter-offer starts from the old offer: leave out what can no longer be traded.
      setSelectedMine((current) => withoutLocked(current, entries));
      setMineTagOptions(collection.userTags ?? []);
      setMineTotal(collection.filteredCount ?? collection.totalCount);
    }

    async function loadTheirs() {
      const inventory = await getPublicInventory(receiverId, {
        q: debouncedSearch,
        rarity,
        tag,
        missing,
        wished,
        marks: true,
        sort,
        limit: 200,
      });
      if (cancelled) return;
      const tags = copyTags(
        inventory.cards.map((card) => ({ userCardId: card.userCardId, cardId: card.card.id })),
      );
      const wanted = new Set(inventory.wantedIds);
      const entries = inventory.cards.map((card) =>
        toEntry(
          card,
          tags.get(card.userCardId) ?? null,
          wanted.has(card.card.id) ? MY_WISHLIST : null,
        ),
      );
      setTheirs(wishesFirst(entries, sort));
      setSelectedTheirs((current) => withoutLocked(current, entries));
      setTheirTagOptions(inventory.userTags ?? []);
      setTheirsTotal(inventory.totalCount);
    }

    const attempt = (load: () => Promise<void>, clear: () => void) =>
      load().then(
        () => true,
        () => {
          if (cancelled) return true;
          clear();
          setFeedback(LOAD_FAILED);
          return false;
        },
      );
    void Promise.all([
      reads('mine') ? attempt(loadMine, () => setMine([])) : true,
      reads('theirs') ? attempt(loadTheirs, () => setTheirs([])) : true,
    ]).then((loaded) => {
      if (!cancelled) bothRead.current = true;
      // A search that fails once must not leave its error over the next one's cards.
      if (!cancelled && loaded.every(Boolean))
        setFeedback((current) => (current === LOAD_FAILED ? null : current));
    });
    return () => {
      cancelled = true;
    };
    // Counter prefill is fixed for the modal lifetime; changing search never
    // clears selected copies, even when they are outside the current page.
  }, [receiverId, debouncedSearch, rarity, filter, sort]);

  useEffect(() => {
    setSeen((previous) => {
      const next = new Map(previous);
      for (const entry of [...(mine ?? []), ...(theirs ?? [])]) next.set(entry.userCardId, entry);
      return next;
    });
  }, [mine, theirs]);

  async function loadMore() {
    const current = tab === 'mine' ? mine : theirs;
    if (!current || isLoadingMore) return;
    const version = listVersion.current;
    setIsLoadingMore(true);
    try {
      if (tab === 'mine') {
        const result = await getCollection({
          q: debouncedSearch,
          rarity: rarity ?? undefined,
          tag: filter.startsWith('tag:') ? filter.slice(4) : null,
          duplicatesOnly: filter === 'duplicates',
          wishedBy: filter === 'wished' ? receiverId : undefined,
          tradeWith: receiverId,
          sort,
          limit: 200,
          offset: current.length,
          facets: false,
        });
        if (version !== listVersion.current) return;
        const tags = copyTags(
          result.cards.map((card) => ({ userCardId: card.userCardId, cardId: card.id })),
        );
        const wanted = new Set(result.wantedIds);
        setMine((previous) => [
          ...(previous ?? []),
          ...result.cards.map((card) =>
            toEntry(
              card,
              tags.get(card.userCardId) ?? null,
              wanted.has(card.id) ? THEIR_WISHLIST : null,
            ),
          ),
        ]);
        setMineTotal(result.filteredCount ?? result.totalCount);
      } else {
        const result = await getPublicInventory(receiverId, {
          q: debouncedSearch,
          rarity,
          tag: filter.startsWith('tag:') ? filter.slice(4) : null,
          missing: filter === 'missing',
          wished: filter === 'wished',
          marks: true,
          sort,
          limit: 200,
          offset: current.length,
        });
        if (version !== listVersion.current) return;
        const tags = copyTags(
          result.cards.map((card) => ({ userCardId: card.userCardId, cardId: card.card.id })),
        );
        const wanted = new Set(result.wantedIds);
        setTheirs((previous) => [
          ...(previous ?? []),
          ...result.cards.map((card) =>
            toEntry(
              card,
              tags.get(card.userCardId) ?? null,
              wanted.has(card.card.id) ? MY_WISHLIST : null,
            ),
          ),
        ]);
        setTheirsTotal(result.totalCount);
      }
    } catch (cause) {
      const message = errorMessage(cause, 'Could not load more cards. Try again.');
      setFeedback(message);
      notify(message);
    } finally {
      setIsLoadingMore(false);
    }
  }

  function toggle(selected: Set<string>, id: string, apply: (next: Set<string>) => void) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    apply(next);
  }

  const visibleMine = useMemo(
    () => (mine ?? []).filter((entry) => rarity === null || entry.rarity === rarity),
    [mine, rarity],
  );
  const visibleTheirs = useMemo(
    () => (theirs ?? []).filter((entry) => rarity === null || entry.rarity === rarity),
    [theirs, rarity],
  );

  const myCoinsValue = parseCoins(myCoins);
  const theirCoinsValue = parseCoins(theirCoins);
  const overBalance = myCoinsValue !== null && coins !== null && myCoinsValue > coins;
  const visibleCoinValue = tab === 'mine' ? myCoinsValue : theirCoinsValue;
  const coinInputId = tab === 'mine' ? 'trade-my-coins' : 'trade-their-coins';
  const coinButtonLabel = tab === 'mine' ? 'Add WikiCoins' : 'Request WikiCoins';

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (myCoinsValue === null || theirCoinsValue === null) {
      setFeedback('Coin stakes must be whole non-negative numbers.');
      return;
    }
    if (overBalance) {
      setFeedback('You cannot cover that WikiCoin stake with your balance.');
      return;
    }
    if (
      selectedMine.size === 0 &&
      selectedTheirs.size === 0 &&
      myCoinsValue === 0 &&
      theirCoinsValue === 0
    ) {
      setFeedback('Add a card or WikiCoins to at least one side of the offer.');
      return;
    }
    const trimmedNote = note.trim();
    setIsSubmitting(true);
    setFeedback(null);
    try {
      let outcome: TradeOutcome = 'PENDING';
      if (isCounter && counter) {
        await counterTrade({
          tradeId: counter.tradeId,
          receiverId,
          senderCardIds: [...selectedMine],
          receiverCardIds: [...selectedTheirs],
          ...(myCoinsValue > 0 ? { senderCoins: myCoinsValue } : {}),
          ...(theirCoinsValue > 0 ? { receiverCoins: theirCoinsValue } : {}),
          ...(trimmedNote ? { senderNote: trimmedNote } : {}),
        });
      } else {
        const created = await createTrade({
          receiverId,
          senderCardIds: [...selectedMine],
          receiverCardIds: [...selectedTheirs],
          ...(myCoinsValue > 0 ? { senderCoins: myCoinsValue } : {}),
          ...(theirCoinsValue > 0 ? { receiverCoins: theirCoinsValue } : {}),
          ...(trimmedNote ? { senderNote: trimmedNote } : {}),
        });
        outcome = created.trade.status ?? 'PENDING';
      }
      onCreated(outcome);
    } catch (cause) {
      const refusedId =
        cause instanceof ApiError && cause.body?.userCardId ? cause.body.userCardId : null;
      // Among every card seen: a search may have taken the refused one off the list.
      const refused = refusedId ? seen.get(refusedId) : undefined;
      if (refused) {
        const without = (current: Set<string>) =>
          new Set([...current].filter((id) => id !== refused.userCardId));
        setSelectedMine(without);
        setSelectedTheirs(without);
      }
      const code = cause instanceof ApiError ? cause.body?.code : null;
      const reason =
        code === 'CARD_FAVORITED'
          ? 'is now a favorite'
          : code === 'LOCKED_IN_AUCTION'
            ? 'is now in an auction'
            : 'changed hands';
      const message = refused
        ? `${refused.displayTitle} ${reason}, so it was taken out of your offer.`
        : answerLost(cause)
          ? 'The connection was lost. Check your Sent offers before trying again.'
          : code === 'ALREADY_OFFERED' || code === 'GIFT_LIMIT'
            ? errorMessage(cause, 'Could not send this offer.')
            : cause instanceof ApiError && cause.status === 409
              ? `${cause.message} Their inventory may have changed - re-pick and retry.`
              : errorMessage(
                  cause,
                  isCounter ? 'Could not send the counter-offer.' : 'Could not propose the trade.',
                );
      setFeedback(message);
      notify(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  const loading = mine === null || theirs === null;

  // Worth of each side, once both hold something and every picked card is known.
  const pickedSide = (selected: ReadonlySet<string>, stake: number | null) => {
    const cards = [...selected].flatMap((id) => seen.get(id)?.face ?? []);
    if (stake === null || cards.length < selected.size) return null;
    return cards.length + stake > 0 ? { cards, coins: stake } : null;
  };
  const giveSide = pickedSide(selectedMine, myCoinsValue);
  const receiveSide = pickedSide(selectedTheirs, theirCoinsValue);

  return (
    <div
      className={cn(
        'fixed inset-0 flex items-center justify-center bg-black/70 p-2 sm:p-4',
        above ? 'z-[80]' : 'z-50',
      )}
      onClick={onClose}
      role="presentation"
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={
          isCounter
            ? `Counter ${receiverUsername}'s offer`
            : `Propose a trade to ${receiverUsername}`
        }
        className="panel flex max-h-[calc(100dvh-1rem)] w-full max-w-6xl flex-col overflow-y-auto p-3 sm:max-h-[90dvh] sm:p-5 [@media(max-height:500px)]:max-h-[calc(100dvh-1rem)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
          <h2 className="col-start-1 row-start-1 min-w-0 truncate text-base font-semibold text-ink sm:max-w-[25%]">
            {isCounter ? 'Counter ' : 'Trade with '}
            <span translate="no" className="text-blue-700 dark:text-blue-300">
              {receiverUsername}
            </span>
          </h2>
          <p
            className="col-span-2 row-start-2 min-w-0 truncate pb-2 text-center text-xs tabular-nums text-ink-muted sm:absolute sm:left-1/2 sm:top-1/2 sm:col-span-1 sm:col-start-auto sm:row-start-auto sm:max-w-[50%] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:pb-0 sm:text-sm"
            role="status"
            aria-live="polite"
          >
            Me: {formatNumber(selectedMine.size)} card{selectedMine.size === 1 ? '' : 's'}
            {myCoinsValue !== null && myCoinsValue > 0 ? ` · ${formatWikicoins(myCoinsValue)}` : ''}
            {' ⇄ '}
            {receiverUsername}: {formatNumber(selectedTheirs.size)} card
            {selectedTheirs.size === 1 ? '' : 's'}
            {theirCoinsValue !== null && theirCoinsValue > 0
              ? ` · ${formatWikicoins(theirCoinsValue)}`
              : ''}
          </p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="col-start-2 row-start-1 rounded-lg p-1.5 text-ink-muted transition-colors hover:bg-surface-raised hover:text-ink-body sm:col-start-3"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        {loading ? (
          <p className="flex items-center justify-center gap-2 py-10 text-sm text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading inventories…
          </p>
        ) : (
          <form
            onSubmit={submit}
            className="flex min-h-0 flex-1 flex-col gap-3 [@media(max-height:500px)]:flex-none"
          >
            <div
              className={cn(SECTION_TABS, 'shrink-0 sm:w-full')}
              role="tablist"
              aria-label="Trade sides"
              onKeyDown={moveWithArrows}
            >
              {(
                [
                  { id: 'mine', label: 'My cards', count: selectedMine.size },
                  {
                    id: 'theirs',
                    label: 'Their cards',
                    count: selectedTheirs.size,
                  },
                ] as const
              ).map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === entry.id}
                  tabIndex={tab === entry.id ? 0 : -1}
                  onClick={() => {
                    setTab(entry.id);
                    setSearch('');
                    setRarity(null);
                    setFilter('');
                    setIsCoinEditorOpen(false);
                  }}
                  className={cn(sectionTab(tab === entry.id), 'sm:flex-1')}
                >
                  {entry.label}
                  {entry.count > 0 ? (
                    <span className="ml-1.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-emerald-700 dark:text-emerald-300">
                      {entry.count}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-[1_1_13rem] basis-48 max-sm:basis-32 sm:max-w-md">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                  aria-hidden
                />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  // Enter in a form field would send the offer.
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.preventDefault();
                  }}
                  placeholder="Search…"
                  aria-label={tab === 'mine' ? 'Search my cards' : 'Search their cards'}
                  className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>

              <div className="relative shrink-0">
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={isCoinEditorOpen}
                  aria-label={coinButtonLabel}
                  onClick={() => setIsCoinEditorOpen((open) => !open)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body transition-colors hover:border-blue-400/60 hover:bg-surface-raised"
                >
                  <WikicoinIcon className="h-4 w-4 text-[10px]" />
                  <span>{coinButtonLabel}</span>
                  {visibleCoinValue !== null && visibleCoinValue > 0 ? (
                    <span className="rounded-full bg-blue-500/15 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-blue-700 dark:text-blue-200">
                      {formatNumber(visibleCoinValue)}
                    </span>
                  ) : null}
                </button>
                {isCoinEditorOpen ? (
                  <div
                    role="dialog"
                    aria-label={`${coinButtonLabel} stake`}
                    className="absolute left-0 top-full z-30 mt-2 w-80 rounded-xl border border-surface-border bg-surface-raised p-3 shadow-2xl max-sm:inset-x-0 max-sm:w-auto"
                  >
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <h3 className="text-sm font-semibold text-ink-body">{coinButtonLabel}</h3>
                      <button
                        type="button"
                        onClick={() => setIsCoinEditorOpen(false)}
                        aria-label="Close WikiCoins editor"
                        className="rounded-md p-1 text-ink-muted hover:bg-surface hover:text-ink-body"
                      >
                        <X className="size-4" aria-hidden />
                      </button>
                    </div>
                    <label htmlFor={coinInputId} className="mb-1.5 block text-xs text-ink-muted">
                      {tab === 'mine' ? 'WikiCoins to add' : 'WikiCoins to request'}
                    </label>
                    <input
                      id={coinInputId}
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      value={tab === 'mine' ? myCoins : theirCoins}
                      onChange={(event) =>
                        tab === 'mine'
                          ? setMyCoins(event.target.value)
                          : setTheirCoins(event.target.value)
                      }
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter') return;
                        event.preventDefault();
                        setIsCoinEditorOpen(false);
                      }}
                      placeholder="0"
                      className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 font-mono text-sm tabular-nums text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                    {tab === 'mine' ? (
                      <p className="mt-2 text-xs tabular-nums text-ink-muted">
                        Balance: {coins === null ? '-' : formatWikicoins(coins)}
                        {overBalance ? (
                          <span className="ml-2 text-red-700 dark:text-red-300">
                            Insufficient balance
                          </span>
                        ) : null}
                      </p>
                    ) : null}
                    <div className="mt-3 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setIsCoinEditorOpen(false)}
                        className="btn-ghost px-3 py-1.5 text-sm"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="max-sm:w-full sm:order-last sm:basis-full">
                <RarityFilters
                  shortOnPhones
                  selected={new Set(rarity ? [rarity] : [])}
                  onToggle={(tier) => setRarity(rarity === tier ? null : tier)}
                  onClear={() => setRarity(null)}
                  label="Filter by rarity"
                />
              </div>
              <div className="flex shrink-0 items-center gap-2 max-sm:w-full max-sm:justify-between">
                <SelectMenu
                  label="Filter cards"
                  value={filter}
                  onChange={setFilter}
                  className="min-w-28 max-w-[11rem]"
                  options={[
                    { value: '', label: 'All cards' },
                    {
                      value: 'wished',
                      label: tab === 'mine' ? THEIR_WISHLIST : MY_WISHLIST,
                      shortLabel: 'Wishlist',
                    },
                    tab === 'mine'
                      ? { value: 'duplicates', label: 'Duplicates' }
                      : { value: 'missing', label: "Cards you don't have", shortLabel: 'Missing' },
                    ...(tab === 'mine' ? mineTagOptions : theirTagOptions).map((tag) => ({
                      value: `tag:${tag}`,
                      label: tag,
                    })),
                  ]}
                />
                <SelectMenu
                  label="Sort cards"
                  value={sort}
                  onChange={setSort}
                  icon={SortIcon}
                  className="min-w-0 max-sm:mr-auto"
                  options={[...bestOption, ...SORT_OPTIONS]}
                />
                <CardGridSizeControl size={cardSize} onChange={setCardSize} />
              </div>
            </div>

            <div className="flex min-h-[11rem] flex-1 flex-col">
              <div className="min-h-0 flex-1 overflow-y-auto rounded-lg [@media(max-height:500px)]:max-h-[60dvh] [@media(max-height:500px)]:flex-none">
                <CardPickGrid
                  entries={tab === 'mine' ? visibleMine : visibleTheirs}
                  selected={tab === 'mine' ? selectedMine : selectedTheirs}
                  onToggle={(id) =>
                    tab === 'mine'
                      ? toggle(selectedMine, id, setSelectedMine)
                      : toggle(selectedTheirs, id, setSelectedTheirs)
                  }
                  size={cardSize}
                  emptyHint={
                    search.trim() || rarity !== null || filter
                      ? tab === 'mine'
                        ? 'None of your cards match those filters.'
                        : 'Nothing of theirs matches those filters.'
                      : tab === 'mine'
                        ? 'You own no cards yet.'
                        : 'They own no cards yet.'
                  }
                />
                {(tab === 'mine' ? (mine?.length ?? 0) : (theirs?.length ?? 0)) <
                (tab === 'mine' ? mineTotal : theirsTotal) ? (
                  <button
                    type="button"
                    onClick={() => void loadMore()}
                    disabled={isLoadingMore}
                    className="btn-ghost my-3 w-full justify-center"
                  >
                    {isLoadingMore
                      ? 'Loading…'
                      : `Load more cards (${formatNumber((tab === 'mine' ? mineTotal : theirsTotal) - (tab === 'mine' ? (mine?.length ?? 0) : (theirs?.length ?? 0)))} remaining)`}
                  </button>
                ) : null}
              </div>
            </div>

            {selectedMine.size + selectedTheirs.size > 0 ? (
              <div className="flex shrink-0 items-center gap-4 overflow-x-auto pb-1">
                <PickedCards
                  label="You give"
                  selected={selectedMine}
                  seen={seen}
                  onRemove={(id) => toggle(selectedMine, id, setSelectedMine)}
                />
                <PickedCards
                  label="You get"
                  selected={selectedTheirs}
                  seen={seen}
                  onRemove={(id) => toggle(selectedTheirs, id, setSelectedTheirs)}
                />
              </div>
            ) : null}

            {giveSide && receiveSide ? (
              <TradeValueCheck oneLine give={giveSide} receive={receiveSide} />
            ) : null}

            {/* Folded on phones, sideways tablets and small laptops, so the cards keep the room. */}
            {noteOpen || note ? null : (
              <button
                type="button"
                onClick={() => setNoteOpen(true)}
                className="btn-ghost shrink-0 justify-center sm:hidden [@media(max-height:820px)]:inline-flex"
              >
                Add a message
              </button>
            )}
            <div
              className={cn(
                'flex shrink-0 flex-wrap gap-1.5',
                !noteOpen && !note && 'max-sm:hidden [@media(max-height:820px)]:hidden',
              )}
              role="group"
              aria-label="Quick messages"
            >
              {tradeNotePresets(new Date()).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setNote(preset)}
                  aria-pressed={note === preset}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-xs ring-1 ring-inset transition-colors',
                    note === preset
                      ? 'bg-blue-500/15 text-blue-700 ring-blue-500/40 dark:text-blue-300'
                      : 'bg-surface-sunken text-ink-muted ring-surface-border hover:text-ink-body',
                  )}
                >
                  {preset}
                </button>
              ))}
            </div>

            <label
              className={cn(
                'block shrink-0',
                !noteOpen && !note && 'max-sm:hidden [@media(max-height:820px)]:hidden',
              )}
            >
              <span className="sr-only">Message to {receiverUsername} (optional)</span>
              <textarea
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={TRADE_NOTE_MAX_LENGTH}
                rows={2}
                placeholder={`Add a message for ${receiverUsername} (optional)`}
                className="w-full resize-none rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              {note.length > TRADE_NOTE_MAX_LENGTH - 40 ? (
                <span className="mt-1 block text-right text-[11px] tabular-nums text-ink-muted">
                  {note.length}/{TRADE_NOTE_MAX_LENGTH}
                </span>
              ) : null}
            </label>

            {feedback ? (
              <p
                role="alert"
                className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-200"
              >
                {feedback}
              </p>
            ) : null}

            <div className="sticky bottom-0 -mx-3 flex shrink-0 gap-2 border-t border-surface-border bg-surface p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:-mx-5 sm:px-5 [@media(max-height:500px)]:static">
              <button type="button" onClick={onClose} className="btn-ghost flex-1 max-sm:flex-none">
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  isSubmitting ||
                  (selectedMine.size === 0 &&
                    selectedTheirs.size === 0 &&
                    myCoinsValue === 0 &&
                    theirCoinsValue === 0)
                }
                className="btn-primary flex-1"
              >
                {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                {isSubmitting
                  ? isCounter
                    ? 'Countering…'
                    : 'Proposing…'
                  : isCounter
                    ? 'Send counter-offer'
                    : 'Send offer'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
