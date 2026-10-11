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
import { Check, Loader2, Search, X } from 'lucide-react';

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
import { copyTags } from '@/lib/collection-groups';
import { TRADE_MAX_CARDS_PER_SIDE } from '@/lib/trades';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { useToast } from './toast-provider';
import { usePlayer } from './player-provider';
import { WikiCard } from './wiki-card';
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
  const [search, setSearch] = useState('');
  const [rarity, setRarity] = useState<RarityTier | null>(null);
  const [myCoins, setMyCoins] = useState(counter ? String(counter.myCoins) : '');
  const [theirCoins, setTheirCoins] = useState(counter ? String(counter.theirCoins) : '');
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { notify } = useToast();

  const isCounter = counter !== undefined;

  useEffect(() => {
    let cancelled = false;
    void Promise.all([getCollection({ limit: 200 }), getPublicInventory(receiverId)])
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
        // Drop pre-filled ids that left either inventory since.
        if (counter) {
          const mineIds = new Set(collection.cards.map((card) => card.userCardId));
          const theirsIds = new Set(inventory.cards.map((card) => card.userCardId));
          setSelectedMine(new Set(counter.myCardIds.filter((id) => mineIds.has(id))));
          setSelectedTheirs(new Set(counter.theirCardIds.filter((id) => theirsIds.has(id))));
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receiverId]);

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
    if (selectedMine.size === 0 || selectedTheirs.size === 0) {
      setFeedback('Pick at least one card on each side.');
      return;
    }
    if (myCoinsValue === null || theirCoinsValue === null) {
      setFeedback('Coin stakes must be whole non-negative numbers.');
      return;
    }
    if (overBalance) {
      setFeedback('You cannot cover that wikicoin stake with your balance.');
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
              <select
                value={rarity ?? ''}
                onChange={(event) => setRarity((event.target.value || null) as RarityTier | null)}
                aria-label="Filter by rarity"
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

            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor={tab === 'mine' ? 'trade-my-coins' : 'trade-their-coins'}
                className="inline-flex items-center gap-1.5 text-xs text-slate-400"
              >
                <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
                {tab === 'mine' ? 'Add wikicoins' : 'Request wikicoins'}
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

            <CardGrid
              entries={tab === 'mine' ? visibleMine : visibleTheirs}
              selected={tab === 'mine' ? selectedMine : selectedTheirs}
              onToggle={(id) =>
                tab === 'mine'
                  ? toggle(selectedMine, id, setSelectedMine)
                  : toggle(selectedTheirs, id, setSelectedTheirs)
              }
              emptyHint={
                tab === 'mine'
                  ? `You hold ${formatNumber(mineTotal)} cards - nothing matches those filters.`
                  : 'They own no cards yet, or nothing matches those filters.'
              }
            />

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

function filterEntries(entries: Entry[], search: string, rarity: RarityTier | null): Entry[] {
  const needle = search.trim().toLowerCase();
  return entries.filter((entry) => {
    if (rarity !== null && entry.rarity !== rarity) return false;
    if (needle && !entry.displayTitle.toLowerCase().includes(needle)) return false;
    return true;
  });
}

function CardGrid({
  entries,
  selected,
  onToggle,
  emptyHint,
}: {
  entries: Entry[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  emptyHint: string;
}) {
  if (entries.length === 0) {
    return (
      <p className="rounded-lg bg-surface-sunken px-3 py-6 text-center text-xs text-slate-500 ring-1 ring-surface-border">
        {emptyHint}
      </p>
    );
  }
  return (
    <ul className="grid max-h-96 grid-cols-2 gap-3 overflow-y-auto rounded-lg bg-surface-sunken p-3 ring-1 ring-surface-border sm:grid-cols-3 lg:grid-cols-4">
      {entries.map((entry) => {
        const active = selected.has(entry.userCardId);
        return (
          <li key={entry.userCardId} className="relative min-w-0">
            <button
              type="button"
              onClick={() => onToggle(entry.userCardId)}
              aria-pressed={active}
              aria-label={`${entry.displayTitle}${entry.copyTag ? ` ${entry.copyTag}` : ''}`}
              className={cn(
                'block w-full rounded-2xl ring-2 ring-offset-2 ring-offset-surface-sunken transition',
                active ? 'ring-emerald-400' : 'ring-transparent hover:ring-slate-500',
              )}
            >
              <WikiCard card={entry.face} interactive={false} />
            </button>
            {active ? (
              <span
                aria-hidden
                className="absolute left-1/2 top-2 flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full bg-emerald-500 text-emerald-950 shadow"
              >
                <Check className="h-4 w-4" />
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
