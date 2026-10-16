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
import { useSession } from 'next-auth/react';
import { Bookmark, Loader2, Search, X } from 'lucide-react';

import {
  ApiError,
  counterTrade,
  createTrade,
  errorMessage,
  getCollection,
  getPublicInventory,
  listWishlist,
  toDisplayCardFromInventory,
  type CollectionCard,
  type PublicInventoryCard,
} from '@/lib/api-client';
import type { DisplayCard } from '@/lib/card-types';
import { type RarityTier } from '@/lib/scoring';
import { RarityFilters } from './rarity-filters';
import { copyTags } from '@/lib/collection-groups';
import { TRADE_MAX_CARDS_TOTAL, TRADE_MAX_COINS_PER_SIDE } from '@/lib/trades';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { useToast } from './toast-provider';
import { usePlayer } from './player-provider';
import { CardPickGrid } from './card-pick-grid';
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
  cardId: string;
  displayTitle: string;
  /** `#n` tag when the same card appears more than once in its list. */
  copyTag: string | null;
  disabledReason: string | null;
  rarity: RarityTier;
  face: DisplayCard;
}

function toEntry(card: CollectionCard | PublicInventoryCard, copyTag: string | null): Entry {
  const face = faceOf(card);
  return {
    userCardId: card.userCardId,
    cardId: face.id,
    displayTitle: face.displayTitle,
    copyTag,
    disabledReason: 'lockReason' in card ? (card.lockReason ?? null) : null,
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
  const { data: session } = useSession();
  const { coins } = usePlayer();
  const [mine, setMine] = useState<Entry[] | null>(null);
  const [theirs, setTheirs] = useState<Entry[] | null>(null);
  const [mineTotal, setMineTotal] = useState(0);
  const [theirsTotal, setTheirsTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedMine, setSelectedMine] = useState<Set<string>>(new Set(counter?.myCardIds ?? []));
  const [selectedTheirs, setSelectedTheirs] = useState<Set<string>>(
    new Set(counter?.theirCardIds ?? []),
  );
  const [tab, setTab] = useState<'mine' | 'theirs'>('mine');
  const [search, setSearch] = useState('');
  const [rarity, setRarity] = useState<RarityTier | null>(null);
  const [mineWishlistIds, setMineWishlistIds] = useState<Set<string> | null>(null);
  const [theirsWishlistIds, setTheirsWishlistIds] = useState<Set<string> | null>(null);
  const [mineWishlistOnly, setMineWishlistOnly] = useState(false);
  const [theirsWishlistOnly, setTheirsWishlistOnly] = useState(false);
  const [myCoins, setMyCoins] = useState(counter ? String(counter.myCoins) : '');
  const [theirCoins, setTheirCoins] = useState(counter ? String(counter.theirCoins) : '');
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { notify } = useToast();

  const isCounter = counter !== undefined;

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      getCollection({ limit: 200, sort: 'rarity' }),
      getPublicInventory(receiverId, { limit: 200, sort: 'rarity' }),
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
        const myUserId = session?.user?.id;
        if (myUserId) {
          void Promise.allSettled([listWishlist(myUserId), listWishlist(receiverId)]).then(
            ([mineWishlist, theirsWishlist]) => {
              if (cancelled) return;
              setMineWishlistIds(
                mineWishlist.status === 'fulfilled'
                  ? new Set(mineWishlist.value.cards.map((card) => card.cardId))
                  : null,
              );
              setTheirsWishlistIds(
                theirsWishlist.status === 'fulfilled'
                  ? new Set(theirsWishlist.value.cards.map((card) => card.cardId))
                  : null,
              );
            },
          );
        }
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
    // Counter prefill is fixed for the modal lifetime.
  }, [receiverId, session?.user?.id]);

  async function loadMoreCards() {
    if (loadingMore) return;
    const side = tab;
    const loaded = side === 'mine' ? (mine?.length ?? 0) : (theirs?.length ?? 0);
    const total = side === 'mine' ? mineTotal : theirsTotal;
    if (loaded >= total) return;

    setLoadingMore(true);
    setFeedback(null);
    try {
      if (side === 'mine') {
        const page = await getCollection({ limit: 200, offset: loaded, sort: 'rarity' });
        setMine((current) => {
          const combined = [...(current ?? []), ...page.cards.map((card) => toEntry(card, null))];
          const tags = copyTags(combined.map(({ userCardId, cardId }) => ({ userCardId, cardId })));
          return combined.map((entry) => ({
            ...entry,
            copyTag: tags.get(entry.userCardId) ?? null,
          }));
        });
      } else {
        const page = await getPublicInventory(receiverId, {
          limit: 200,
          offset: loaded,
          sort: 'rarity',
        });
        setTheirs((current) => {
          const combined = [...(current ?? []), ...page.cards.map((card) => toEntry(card, null))];
          const tags = copyTags(combined.map(({ userCardId, cardId }) => ({ userCardId, cardId })));
          return combined.map((entry) => ({
            ...entry,
            copyTag: tags.get(entry.userCardId) ?? null,
          }));
        });
      }
    } catch (cause) {
      setFeedback(errorMessage(cause, 'Could not load more cards. Try again.'));
    } finally {
      setLoadingMore(false);
    }
  }

  function toggleCard(side: 'mine' | 'theirs', id: string) {
    const selected = side === 'mine' ? selectedMine : selectedTheirs;
    const setSelected = side === 'mine' ? setSelectedMine : setSelectedTheirs;
    const next = new Set(selected);
    if (next.has(id)) {
      next.delete(id);
      setSelected(next);
      return;
    }
    if (selectedMine.size + selectedTheirs.size >= TRADE_MAX_CARDS_TOTAL) {
      setFeedback(`A trade can include at most ${TRADE_MAX_CARDS_TOTAL} cards total.`);
      return;
    }
    next.add(id);
    setSelected(next);
    setFeedback(null);
  }

  const visibleMine = useMemo(
    () => filterEntries(mine ?? [], search, rarity, mineWishlistOnly, mineWishlistIds),
    [mine, search, rarity, mineWishlistOnly, mineWishlistIds],
  );
  const visibleTheirs = useMemo(
    () => filterEntries(theirs ?? [], search, rarity, theirsWishlistOnly, theirsWishlistIds),
    [theirs, search, rarity, theirsWishlistOnly, theirsWishlistIds],
  );

  const myCoinsValue = parseCoins(myCoins);
  const theirCoinsValue = parseCoins(theirCoins);
  const overBalance = myCoinsValue !== null && coins !== null && myCoinsValue > coins;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (
      selectedMine.size === 0 &&
      selectedTheirs.size === 0 &&
      (myCoinsValue ?? 0) === 0 &&
      (theirCoinsValue ?? 0) === 0
    ) {
      setFeedback('Add a card or WikiCoins to at least one side of the trade.');
      return;
    }
    if (myCoinsValue === null || theirCoinsValue === null) {
      setFeedback('Coin stakes must be whole non-negative numbers.');
      return;
    }
    if (overBalance) {
      setFeedback('You cannot cover that WikiCoin stake with your balance.');
      return;
    }
    if (
      (myCoinsValue ?? 0) > TRADE_MAX_COINS_PER_SIDE ||
      (theirCoinsValue ?? 0) > TRADE_MAX_COINS_PER_SIDE
    ) {
      setFeedback(
        `A trade can include at most ${formatWikicoins(TRADE_MAX_COINS_PER_SIDE)} from each player.`,
      );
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
          ...(note.trim() ? { senderNote: note.trim() } : {}),
          ...(myCoinsValue > 0 ? { senderCoins: myCoinsValue } : {}),
          ...(theirCoinsValue > 0 ? { receiverCoins: theirCoinsValue } : {}),
        });
      } else {
        await createTrade({
          receiverId,
          senderCardIds: [...selectedMine],
          receiverCardIds: [...selectedTheirs],
          ...(note.trim() ? { senderNote: note.trim() } : {}),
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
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
        className="panel max-h-[90vh] w-full max-w-4xl space-y-4 overflow-y-auto p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="truncate text-base font-semibold text-white">
            {isCounter ? 'Counter ' : 'Trade with '}
            <span className="text-blue-300">{receiverUsername}</span>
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

        <p className="text-center text-sm tabular-nums text-slate-400" role="status">
          Me: {formatNumber(selectedMine.size)} card{selectedMine.size === 1 ? '' : 's'}
          {myCoinsValue !== null && myCoinsValue > 0 ? ` · ${formatWikicoins(myCoinsValue)}` : ''}
          {' ⇄ '}
          {receiverUsername}: {formatNumber(selectedTheirs.size)} card
          {selectedTheirs.size === 1 ? '' : 's'}
          {theirCoinsValue !== null && theirCoinsValue > 0
            ? ` · ${formatWikicoins(theirCoinsValue)}`
            : ''}
          {' · '}
          {selectedMine.size + selectedTheirs.size}/{TRADE_MAX_CARDS_TOTAL} cards
        </p>

        {loading ? (
          <p className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading inventories…
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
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
                      : 'border-transparent text-slate-400 hover:text-slate-200',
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

            <div className="flex flex-wrap items-center gap-2">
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
                  className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <RarityFilters
                selected={new Set(rarity ? [rarity] : [])}
                onToggle={(tier) => setRarity(rarity === tier ? null : tier)}
                onClear={() => setRarity(null)}
                label="Filter by rarity"
              />
              {(tab === 'mine' ? mineWishlistIds : theirsWishlistIds) !== null ? (
                <button
                  type="button"
                  aria-pressed={tab === 'mine' ? mineWishlistOnly : theirsWishlistOnly}
                  onClick={() =>
                    tab === 'mine'
                      ? setMineWishlistOnly((value) => !value)
                      : setTheirsWishlistOnly((value) => !value)
                  }
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs transition-colors',
                    (tab === 'mine' ? mineWishlistOnly : theirsWishlistOnly)
                      ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
                      : 'border-surface-border text-slate-400 hover:text-slate-200',
                  )}
                >
                  <Bookmark className="h-3.5 w-3.5" aria-hidden />
                  Wishlist cards
                </button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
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
                max={TRADE_MAX_COINS_PER_SIDE}
                step={1}
                inputMode="numeric"
                value={tab === 'mine' ? myCoins : theirCoins}
                onChange={(event) =>
                  tab === 'mine'
                    ? setMyCoins(event.target.value)
                    : setTheirCoins(event.target.value)
                }
                placeholder="0"
                className="w-28 rounded-lg border border-surface-border bg-surface-sunken px-3 py-1.5 font-mono text-sm tabular-nums text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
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

            <CardPickGrid
              entries={(tab === 'mine' ? visibleMine : visibleTheirs).map((entry) => ({
                ...entry,
                disabledReason: entry.disabledReason,
              }))}
              selected={tab === 'mine' ? selectedMine : selectedTheirs}
              onToggle={(id) => toggleCard(tab, id)}
              emptyHint={
                tab === 'mine'
                  ? `You hold ${formatNumber(mineTotal)} cards - nothing matches those filters.`
                  : 'They own no cards yet, or nothing matches those filters.'
              }
            />

            {(tab === 'mine' ? (mine?.length ?? 0) : (theirs?.length ?? 0)) <
            (tab === 'mine' ? mineTotal : theirsTotal) ? (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => void loadMoreCards()}
                  disabled={loadingMore}
                  className="btn-ghost inline-flex items-center gap-2"
                >
                  {loadingMore ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  {loadingMore ? 'Loading…' : 'Load more cards'}
                </button>
              </div>
            ) : null}

            <div>
              <label
                htmlFor="trade-note"
                className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
              >
                Note (optional)
              </label>
              <input
                id="trade-note"
                type="text"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={280}
                placeholder="Why is this a fair swap?"
                className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            {feedback ? (
              <p
                role="alert"
                className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
              >
                {feedback}
              </p>
            ) : null}

            <div className="flex gap-2">
              <button type="button" onClick={onClose} className="btn-ghost flex-1">
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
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

function filterEntries(
  entries: Entry[],
  search: string,
  rarity: RarityTier | null,
  wishlistOnly: boolean,
  wishlistIds: Set<string> | null,
): Entry[] {
  const needle = search.trim().toLowerCase();
  return entries.filter((entry) => {
    if (wishlistOnly && (!wishlistIds || !wishlistIds.has(entry.cardId))) return false;
    if (rarity !== null && entry.rarity !== rarity) return false;
    if (
      needle &&
      !entry.displayTitle.toLowerCase().includes(needle) &&
      !entry.face.snippet.toLowerCase().includes(needle)
    )
      return false;
    return true;
  });
}
