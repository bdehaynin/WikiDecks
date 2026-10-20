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

import { useEffect, useMemo, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';

import {
  ApiError,
  counterTrade,
  createTrade,
  errorMessage,
  getCollection,
  getPublicInventory,
  toDisplayCardFromInventory,
  type CollectionCard,
  type PublicInventoryCard,
} from '@/lib/api-client';
import type { DisplayCard } from '@/lib/card-types';
import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { RARITY_CHIP } from '@/lib/rarity-styles';
import { copyTags } from '@/lib/collection-groups';
import { TRADE_MAX_CARDS_PER_SIDE } from '@/lib/trades';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';
import { useDebouncedValue } from '@/lib/use-debounced-value';

import { useToast } from './toast-provider';
import { usePlayer } from './player-provider';
import { CardPickGrid } from './card-pick-grid';
import { CardGridSizeControl, useCardGridSize } from './card-grid-size';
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
}

function toEntry(card: CollectionCard | PublicInventoryCard, copyTag: string | null): Entry {
  const face = faceOf(card);
  return {
    userCardId: card.userCardId,
    displayTitle: face.displayTitle,
    copyTag,
    rarity: face.rarity,
    face,
  };
}

function parseCoins(raw: string): number | null {
  if (raw.trim() === '') return 0;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) return null;
  return value;
}

export function TradeProposalModal({
  receiverId,
  receiverUsername,
  onClose,
  onCreated,
  counter,
}: {
  receiverId: string;
  receiverUsername: string;
  onClose: () => void;
  onCreated: () => void;
  counter?: CounterPrefill;
}) {
  const { coins } = usePlayer();
  const [mine, setMine] = useState<Entry[] | null>(null);
  const [theirs, setTheirs] = useState<Entry[] | null>(null);
  const [mineTotal, setMineTotal] = useState(0);
  const [theirsTotal, setTheirsTotal] = useState(0);
  const [selectedMine, setSelectedMine] = useState<Set<string>>(new Set(counter?.myCardIds ?? []));
  const [selectedTheirs, setSelectedTheirs] = useState<Set<string>>(
    new Set(counter?.theirCardIds ?? []),
  );
  const [tab, setTab] = useState<'mine' | 'theirs'>('mine');
  const [cardSize, setCardSize] = useCardGridSize();
  const [search, setSearch] = useState('');
  const [rarity, setRarity] = useState<RarityTier | null>(null);
  const [myCoins, setMyCoins] = useState(counter ? String(counter.myCoins) : '');
  const [theirCoins, setTheirCoins] = useState(counter ? String(counter.theirCoins) : '');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { notify } = useToast();

  const isCounter = counter !== undefined;
  const debouncedSearch = useDebouncedValue(search, 250);

  useEffect(() => {
    let cancelled = false;
    setMine(null);
    setTheirs(null);
    void Promise.all([
      getCollection({
        q: debouncedSearch,
        rarity: rarity ?? undefined,
        sort: 'date-added',
        limit: 200,
      }),
      getPublicInventory(receiverId, { q: debouncedSearch, sort: 'date-added', limit: 200 }),
    ])
      .then(([collection, inventory]) => {
        if (cancelled) return;
        const mineTags = copyTags(
          collection.cards.map((card) => ({ userCardId: card.userCardId, cardId: card.id })),
        );
        const theirsTags = copyTags(
          inventory.cards.map((card) => ({ userCardId: card.userCardId, cardId: card.card.id })),
        );
        setMine(
          collection.cards.map((card) => toEntry(card, mineTags.get(card.userCardId) ?? null)),
        );
        setTheirs(
          inventory.cards.map((card) => toEntry(card, theirsTags.get(card.userCardId) ?? null)),
        );
        setMineTotal(collection.totalCount);
        setTheirsTotal(inventory.totalCount);
      })
      .catch(() => {
        if (!cancelled) {
          setMine([]);
          setTheirs([]);
          setFeedback('Could not load inventories. Close and try again.');
        }
      });
    return () => {
      cancelled = true;
    };
    // Counter prefill is fixed for the modal lifetime; changing search never
    // clears selected copies, even when they are outside the current page.
  }, [receiverId, debouncedSearch, rarity]);

  async function loadMore() {
    const current = tab === 'mine' ? mine : theirs;
    if (!current || isLoadingMore) return;
    setIsLoadingMore(true);
    try {
      if (tab === 'mine') {
        const result = await getCollection({
          q: debouncedSearch,
          rarity: rarity ?? undefined,
          sort: 'date-added',
          limit: 200,
          offset: current.length,
        });
        const tags = copyTags(
          result.cards.map((card) => ({ userCardId: card.userCardId, cardId: card.id })),
        );
        setMine((previous) => [
          ...(previous ?? []),
          ...result.cards.map((card) => toEntry(card, tags.get(card.userCardId) ?? null)),
        ]);
        setMineTotal(result.totalCount);
      } else {
        const result = await getPublicInventory(receiverId, {
          q: debouncedSearch,
          sort: 'date-added',
          limit: 200,
          offset: current.length,
        });
        const tags = copyTags(
          result.cards.map((card) => ({ userCardId: card.userCardId, cardId: card.card.id })),
        );
        setTheirs((previous) => [
          ...(previous ?? []),
          ...result.cards.map((card) => toEntry(card, tags.get(card.userCardId) ?? null)),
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
    else if (next.size < TRADE_MAX_CARDS_PER_SIDE) next.add(id);
    apply(next);
  }

  const visibleMine = useMemo(
    () => filterEntries(mine ?? [], search, rarity),
    [mine, search, rarity],
  );
  const visibleTheirs = useMemo(
    () => filterEntries(theirs ?? [], search, rarity),
    [theirs, search, rarity],
  );

  const myCoinsValue = parseCoins(myCoins);
  const theirCoinsValue = parseCoins(theirCoins);
  const overBalance = myCoinsValue !== null && coins !== null && myCoinsValue > coins;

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
    setIsSubmitting(true);
    setFeedback(null);
    try {
      if (isCounter && counter) {
        await counterTrade({
          tradeId: counter.tradeId,
          receiverId,
          senderCardIds: [...selectedMine],
          receiverCardIds: [...selectedTheirs],
          ...(myCoinsValue > 0 ? { senderCoins: myCoinsValue } : {}),
          ...(theirCoinsValue > 0 ? { receiverCoins: theirCoinsValue } : {}),
        });
      } else {
        await createTrade({
          receiverId,
          senderCardIds: [...selectedMine],
          receiverCardIds: [...selectedTheirs],
          ...(myCoinsValue > 0 ? { senderCoins: myCoinsValue } : {}),
          ...(theirCoinsValue > 0 ? { receiverCoins: theirCoinsValue } : {}),
        });
      }
      onCreated();
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.status === 409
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-2 sm:p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={
          isCounter
            ? `Counter ${receiverUsername}'s offer`
            : `Propose a trade to ${receiverUsername}`
        }
        className="panel flex max-h-[calc(100dvh-1rem)] w-full max-w-6xl flex-col overflow-hidden p-3 sm:max-h-[90dvh] sm:p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="truncate text-base font-semibold text-ink">
            {isCounter ? 'Counter ' : 'Trade with '}
            <span className="text-blue-300">{receiverUsername}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-surface-raised hover:text-ink-body"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <p className="shrink-0 py-2 text-center text-sm tabular-nums text-slate-400" role="status">
          Me: {formatNumber(selectedMine.size)} card{selectedMine.size === 1 ? '' : 's'}
          {myCoinsValue !== null && myCoinsValue > 0 ? ` · ${formatWikicoins(myCoinsValue)}` : ''}
          {' ⇄ '}
          {receiverUsername}: {formatNumber(selectedTheirs.size)} card
          {selectedTheirs.size === 1 ? '' : 's'}
          {theirCoinsValue !== null && theirCoinsValue > 0
            ? ` · ${formatWikicoins(theirCoinsValue)}`
            : ''}
        </p>

        {loading ? (
          <p className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading inventories…
          </p>
        ) : (
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-3">
            <div
              className="grid grid-cols-2 border-b border-surface-border"
              role="tablist"
              aria-label="Trade sides"
            >
              {(
                [
                  { id: 'mine', label: 'My cards', count: selectedMine.size },
                  {
                    id: 'theirs',
                    label: `${receiverUsername}'s cards`,
                    count: selectedTheirs.size,
                  },
                ] as const
              ).map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === entry.id}
                  onClick={() => {
                    setTab(entry.id);
                    setSearch('');
                    setRarity(null);
                  }}
                  className={cn(
                    'border-b-2 px-3 py-2 text-sm font-medium transition-colors',
                    tab === entry.id
                      ? 'border-emerald-400 text-emerald-300'
                      : 'border-transparent text-slate-400 hover:text-ink-body',
                  )}
                >
                  {entry.label}
                  {entry.count > 0 ? (
                    <span className="ml-1.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-emerald-300">
                      {entry.count}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>

            <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative min-w-0 flex-1 basis-48">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                  aria-hidden
                />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search…"
                  aria-label={`Search ${tab === 'mine' ? 'my cards' : `${receiverUsername}'s cards`}`}
                  className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-ink-body placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <div
                className="-mx-1 flex min-w-0 gap-1.5 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0"
                role="group"
                aria-label="Filter by rarity"
              >
                <button
                  type="button"
                  aria-pressed={rarity === null}
                  onClick={() => setRarity(null)}
                  className={cn(
                    'shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                    rarity === null
                      ? 'border-blue-400 bg-blue-500/20 text-blue-200'
                      : 'border-surface-border bg-surface-sunken text-slate-400 hover:text-ink-body',
                  )}
                >
                  All
                </button>
                {RARITY_TIERS.map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    aria-pressed={rarity === tier}
                    onClick={() => setRarity((current) => (current === tier ? null : tier))}
                    className={cn(
                      'shrink-0 rounded-full border border-transparent px-2.5 py-1 text-xs font-medium transition-colors',
                      RARITY_CHIP[tier],
                      rarity === tier && 'ring-2 ring-inset ring-current',
                    )}
                  >
                    {RARITY_LABELS[tier]}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <label
                htmlFor={tab === 'mine' ? 'trade-my-coins' : 'trade-their-coins'}
                className="inline-flex items-center gap-1.5 text-xs text-slate-400"
              >
                <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
                {tab === 'mine' ? 'Add WikiCoins' : 'Request WikiCoins'}
              </label>
              <input
                id={tab === 'mine' ? 'trade-my-coins' : 'trade-their-coins'}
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
                placeholder="0"
                className="w-28 rounded-lg border border-surface-border bg-surface-sunken px-3 py-1.5 font-mono text-sm tabular-nums text-ink-body placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              {tab === 'mine' ? (
                <span className="text-xs tabular-nums text-slate-500">
                  Balance: {coins === null ? '-' : formatWikicoins(coins)}
                </span>
              ) : (
                <span className="text-xs text-slate-500">
                  {theirsTotal > 0 ? `${formatNumber(theirsTotal)} cards to pick from` : null}
                </span>
              )}
            </div>

            <div className="flex min-h-0 flex-1 flex-col">
              <div className="mb-2 flex shrink-0 items-center justify-between gap-3">
                <p className="text-xs text-slate-500">Select up to 6 cards for this side.</p>
                <CardGridSizeControl size={cardSize} onChange={setCardSize} />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto rounded-lg">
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
                    tab === 'mine'
                      ? `You hold ${formatNumber(mineTotal)} cards - nothing matches those filters.`
                      : 'They own no cards yet, or nothing matches those filters.'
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

            {feedback ? (
              <p
                role="alert"
                className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
              >
                {feedback}
              </p>
            ) : null}

            <div className="sticky bottom-0 -mx-3 flex shrink-0 gap-2 border-t border-surface-border bg-surface p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:-mx-5 sm:px-5">
              <button type="button" onClick={onClose} className="btn-ghost flex-1">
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
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-emerald-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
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

function filterEntries(entries: Entry[], search: string, rarity: RarityTier | null): Entry[] {
  const needle = search.trim().toLowerCase();
  return entries.filter((entry) => {
    if (rarity !== null && entry.rarity !== rarity) return false;
    if (needle && !entry.displayTitle.toLowerCase().includes(needle)) return false;
    return true;
  });
}
