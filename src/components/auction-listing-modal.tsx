'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Gavel, Loader2 } from 'lucide-react';
import {
  ApiError,
  createAuction,
  errorMessage,
  getAverageSalePrice,
  listAuctions,
  type CollectionCard,
} from '@/lib/api-client';
import { getWholeCollection } from '@/lib/whole-collection';
import type { DisplayCard } from '@/lib/card-types';
import { copyTags } from '@/lib/collection-groups';
import { formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';
import { TIER_LIMITS } from '@/lib/pro';
import {
  AUCTION_MAX_PRICE,
  AUCTION_MAX_STARTING_BID,
  MARKETPLACE_FEE_BPS,
  minimumBuyout,
  splitBuyout,
} from '@/lib/auctions';
import { WikiCard } from './wiki-card';
import { WikicoinIcon } from './wikicoin-icon';
import { ModalShell } from './modal-shell';
import { useToast } from './toast-provider';
import { usePlayer } from './player-provider';

const DURATION_OPTIONS = [1 / 6, 0.5, 1, 3, 6, 12] as const;
const EMPTY_LISTED: ReadonlySet<string> = new Set();

// ---------------------------------------------------------------------------
// Create-listing modal
// ---------------------------------------------------------------------------

export function AuctionListingModal({
  listedCopyIds = EMPTY_LISTED,
  initialCard,
  activeCount,
  maxActive,
  onClose,
  onCreated,
  onChooseAnother,
}: {
  listedCopyIds?: ReadonlySet<string>;
  initialCard?: DisplayCard;
  activeCount?: number;
  maxActive?: number;
  onClose: () => void;
  onCreated: () => void;
  onChooseAnother?: () => void;
}) {
  const [cards, setCards] = useState<CollectionCard[] | null>(null);
  const [isLoadingCards, setIsLoadingCards] = useState(true);
  const [selectedId, setSelectedId] = useState('');
  const [startingBid, setStartingBid] = useState('10');
  /** Optional Buy now price; empty means auction only. */
  const [buyout, setBuyout] = useState('');
  const [durationHours, setDurationHours] = useState<number>(1);
  const [averageSale, setAverageSale] = useState<{ average: number; count: number } | null>(null);
  const [averageLoading, setAverageLoading] = useState(false);
  const [averageFailed, setAverageFailed] = useState(false);
  const [contextActiveCount, setContextActiveCount] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { notify } = useToast();
  const { isPro } = usePlayer();
  const listingLimit =
    maxActive ?? (isPro ? TIER_LIMITS.PRO.maxActiveAuctions : TIER_LIMITS.FREE.maxActiveAuctions);

  useEffect(() => {
    if (activeCount !== undefined) return;
    let cancelled = false;
    void listAuctions({ mine: true, limit: listingLimit })
      .then((result) => {
        if (!cancelled) setContextActiveCount(result.auctions.length);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeCount, listingLimit]);

  useEffect(() => {
    let cancelled = false;
    const collection: Promise<CollectionCard[]> = initialCard?.userCardId
      ? Promise.resolve([
          { ...initialCard, userCardId: initialCard.userCardId, tags: [], inAuction: false },
        ] as CollectionCard[])
      : getWholeCollection(initialCard ? { q: initialCard.wikiTitle } : {});
    void collection
      .then((owned) => {
        if (!cancelled) {
          const eligibleCards = initialCard
            ? owned.filter((card) => card.id === initialCard.id)
            : owned;
          setCards(eligibleCards);
          const first = eligibleCards.find(
            (card) => !card.inAuction && !card.isFavorite && !listedCopyIds.has(card.userCardId),
          );
          if (first) setSelectedId(first.userCardId);
        }
      })
      .catch((cause) => {
        if (!cancelled)
          setFeedback(
            errorMessage(cause, 'Could not load your collection. Close this dialog and try again.'),
          );
      })
      .finally(() => {
        if (!cancelled) setIsLoadingCards(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialCard, listedCopyIds]);

  // Eligible means owned AND out of escrow: the `inAuction` flag is the
  // source of truth, with the board snapshot as a belt-and-braces fallback
  // for listings created moments ago on another device.
  const listable = (cards ?? []).filter(
    (card) => !card.isFavorite && !card.inAuction && !listedCopyIds.has(card.userCardId),
  );
  const selectedCard = listable.find((card) => card.userCardId === selectedId) ?? null;
  const selectedCardId = selectedCard?.id ?? null;
  useEffect(() => {
    let cancelled = false;
    setAverageSale(null);
    setAverageFailed(false);
    if (!selectedCardId) {
      setAverageLoading(false);
      return undefined;
    }
    setAverageLoading(true);
    void getAverageSalePrice(selectedCardId)
      .then((result) => {
        if (!cancelled) setAverageSale({ average: result.average, count: result.count });
      })
      .catch(() => {
        if (!cancelled) setAverageFailed(true);
      })
      .finally(() => {
        if (!cancelled) setAverageLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCardId]);

  // Duplicate copies read `#n` so sister instances are distinguishable.
  const copyTagFor = useMemo(
    () => copyTags((cards ?? []).map((card) => ({ userCardId: card.userCardId, cardId: card.id }))),
    [cards],
  );

  const bidValue = Number.parseInt(startingBid, 10);
  const buyoutFloor = minimumBuyout(Number.isSafeInteger(bidValue) && bidValue > 0 ? bidValue : 1);
  const buyoutValue = Number(buyout);
  const buyoutSplit =
    buyout.trim() !== '' && Number.isSafeInteger(buyoutValue) && buyoutValue >= buyoutFloor
      ? splitBuyout(buyoutValue)
      : null;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (isSubmitting) return;
    const bid = Number(startingBid);
    if (!selectedCard) {
      setFeedback('Pick a card from your collection first.');
      return;
    }
    if (!Number.isSafeInteger(bid) || bid < 1 || bid > AUCTION_MAX_STARTING_BID) {
      setFeedback(
        `The starting price must be between 1 and ${formatWikicoins(AUCTION_MAX_STARTING_BID)}.`,
      );
      return;
    }
    const buyNow = buyout.trim() === '' ? null : Number(buyout);
    if (
      buyNow !== null &&
      (!Number.isSafeInteger(buyNow) || buyNow < minimumBuyout(bid) || buyNow > AUCTION_MAX_PRICE)
    ) {
      setFeedback(
        `The Buy now price must be at least ${formatWikicoins(minimumBuyout(bid))}, 20% above the starting price. Leave it empty for an auction only.`,
      );
      return;
    }
    setIsSubmitting(true);
    setFeedback(null);
    try {
      await createAuction({
        userCardId: selectedId,
        startingBid: bid,
        buyoutPrice: buyNow,
        durationHours,
      });
      notify('Your card is listed for auction.', 'success');
      onCreated();
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.status === 403
          ? cause.message
          : errorMessage(cause, 'Could not create the listing.');
      setFeedback(message);
      notify(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <ModalShell title="List a card" onClose={onClose} wide>
      {isLoadingCards ? (
        <p className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Loading your collection…
        </p>
      ) : cards === null && feedback ? (
        <p role="alert" className="py-4 text-sm text-red-700 dark:text-red-300">
          {feedback}
        </p>
      ) : listable.length === 0 ? (
        <div className="space-y-3 py-4 text-center">
          <p className="text-sm text-ink-secondary">Nothing available to list.</p>
          <p className="text-xs text-slate-500">
            Remove a card from favorites and make sure it is not committed to an auction, trade, or
            battle.{' '}
            <Link href="/pack" className="text-blue-400 hover:text-blue-300">
              Open a pack
            </Link>{' '}
            to get more cards.
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-surface-border bg-surface-sunken px-3 py-2">
            <div>
              <p className="font-semibold text-ink">List a card for auction</p>
              <p className="mt-0.5 text-xs text-ink-muted">
                Your card stays reserved until the auction ends.
              </p>
            </div>
            <span className="shrink-0 text-xs text-ink-muted">
              Active listings:{' '}
              <span className="font-semibold text-ink-body">
                {activeCount ?? contextActiveCount ?? '…'}/{listingLimit}
              </span>
            </span>
          </div>

          <div className="grid gap-4 rounded-2xl border border-surface-border bg-surface-sunken p-3 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-center sm:p-4">
            <div className="mx-auto w-32 sm:w-36">
              {selectedCard ? (
                <WikiCard card={selectedCard} interactive={false} size="md" action={null} />
              ) : (
                <div className="aspect-[5/7] rounded-xl border border-surface-border bg-black/20" />
              )}
            </div>
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-lg font-bold text-ink">
                    {selectedCard?.displayTitle ?? 'Choose a card'}
                  </p>
                  {selectedCard ? (
                    <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      {selectedCard.rarityLabel}
                      {copyTagFor.get(selectedCard.userCardId)
                        ? ` · Copy ${copyTagFor.get(selectedCard.userCardId)}`
                        : ''}
                    </p>
                  ) : null}
                </div>
                <div className="text-right">
                  <p className="text-[11px] uppercase tracking-wider text-slate-500">
                    Average sale
                  </p>
                  <p className="mt-0.5 flex items-center justify-end gap-1 font-semibold text-emerald-700 dark:text-emerald-300">
                    {averageLoading
                      ? 'Loading…'
                      : averageFailed
                        ? 'Unavailable'
                        : averageSale?.count
                          ? formatWikicoins(averageSale.average)
                          : 'No sales yet'}
                    {averageSale?.count ? <WikicoinIcon className="h-4 w-4" aria-hidden /> : null}
                  </p>
                  {averageSale?.count ? (
                    <p className="text-[11px] text-slate-500">
                      From {averageSale.count} completed sales
                    </p>
                  ) : null}
                </div>
              </div>
              {onChooseAnother ? (
                <button
                  type="button"
                  className="text-sm font-medium text-emerald-400 hover:text-emerald-300"
                  onClick={onChooseAnother}
                >
                  Choose another card
                </button>
              ) : null}
              {!initialCard ? (
                <div>
                  <label
                    id="listing-card-label"
                    htmlFor="listing-card"
                    className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-ink-muted"
                  >
                    Choose a card ({listable.length} available)
                  </label>
                  <select
                    id="listing-card"
                    value={selectedId}
                    onChange={(event) => setSelectedId(event.target.value)}
                    className="w-full rounded-lg border border-surface-border bg-surface-raised px-3 py-2.5 text-sm text-ink-body focus:border-emerald-400 focus:outline-none focus:ring-1 focus:ring-emerald-400"
                  >
                    {listable.map((card) => (
                      <option key={card.userCardId} value={card.userCardId}>
                        {card.displayTitle}
                        {copyTagFor.get(card.userCardId)
                          ? ` · ${copyTagFor.get(card.userCardId)}`
                          : ''}{' '}
                        · {card.rarityLabel}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-slate-500">
                    Pick the exact copy you want to reserve for this auction.
                  </p>
                </div>
              ) : null}
            </div>
          </div>

          <div>
            <label
              htmlFor="listing-bid"
              className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-ink-muted"
            >
              Starting price
            </label>
            <div className="grid grid-cols-[44px_1fr_44px] overflow-hidden rounded-xl border border-surface-border bg-surface-sunken">
              <button
                type="button"
                aria-label="Decrease starting price"
                onClick={() =>
                  setStartingBid((value) =>
                    String(Math.max(1, (Number.parseInt(value, 10) || 1) - 1)),
                  )
                }
                className="border-r border-surface-border text-lg text-ink-muted hover:bg-white/5"
              >
                −
              </button>
              <div className="flex items-center justify-center gap-2 px-3">
                <WikicoinIcon className="h-4 w-4 text-slate-500" aria-hidden />
                <input
                  id="listing-bid"
                  type="number"
                  min={1}
                  max={AUCTION_MAX_STARTING_BID}
                  step={1}
                  value={startingBid}
                  onChange={(event) => setStartingBid(event.target.value)}
                  className="w-28 bg-transparent py-2.5 text-center text-lg font-semibold tabular-nums text-ink [appearance:textfield] focus:outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
              </div>
              <button
                type="button"
                aria-label="Increase starting price"
                onClick={() =>
                  setStartingBid((value) =>
                    String(
                      Math.min(AUCTION_MAX_STARTING_BID, (Number.parseInt(value, 10) || 0) + 1),
                    ),
                  )
                }
                className="border-l border-surface-border text-lg text-ink-muted hover:bg-white/5"
              >
                +
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              From 1 to {formatWikicoins(AUCTION_MAX_STARTING_BID)}.
            </p>
          </div>

          <div>
            <label
              htmlFor="listing-buyout"
              className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-ink-muted"
            >
              Buy now price (optional)
            </label>
            <div className="flex items-center gap-2 rounded-xl border border-surface-border bg-surface-sunken px-3">
              <WikicoinIcon className="h-4 w-4 text-slate-500" aria-hidden />
              <input
                id="listing-buyout"
                type="number"
                inputMode="numeric"
                step={1}
                value={buyout}
                placeholder={`At least ${buyoutFloor.toLocaleString()}`}
                onChange={(event) => setBuyout(event.target.value)}
                className="w-full bg-transparent py-2.5 text-lg font-semibold tabular-nums text-ink [appearance:textfield] placeholder:text-sm placeholder:font-normal placeholder:text-slate-500 focus:outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {buyoutSplit
                ? `A player can buy the card at once for ${formatWikicoins(buyoutSplit.price)}. You would receive ${formatWikicoins(buyoutSplit.sellerReceives)} after the ${MARKETPLACE_FEE_BPS / 100}% Buy now fee.`
                : `Leave empty for an auction only. A Buy now price must be at least 20% above the starting price (${formatWikicoins(buyoutFloor)} here); a ${MARKETPLACE_FEE_BPS / 100}% fee applies when someone buys now.`}
            </p>
          </div>

          <div>
            <p className="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Auction duration
            </p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Auction duration">
              {DURATION_OPTIONS.map((hours) => (
                <button
                  key={hours}
                  type="button"
                  aria-pressed={durationHours === hours}
                  onClick={() => setDurationHours(hours)}
                  className={cn(
                    'rounded-full border px-3 py-1.5 text-sm transition-colors',
                    durationHours === hours
                      ? 'border-emerald-400 bg-emerald-400 text-slate-950'
                      : 'border-surface-border text-ink-muted hover:border-slate-500 hover:text-ink',
                  )}
                >
                  {hours < 1 ? `${Math.round(hours * 60)} min` : `${hours} h`}
                </button>
              ))}
            </div>
          </div>

          {feedback ? (
            <p
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-200"
            >
              {feedback}
            </p>
          ) : null}

          <div className="grid grid-cols-2 gap-2 border-t border-surface-border pt-3">
            <button type="button" onClick={onClose} className="btn-ghost w-full justify-center">
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !selectedCard}
              className="btn-primary w-full justify-center bg-emerald-400 text-slate-950 hover:bg-emerald-300"
            >
              {isSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Gavel className="h-4 w-4" aria-hidden />
              )}
              {isSubmitting ? 'Listing…' : 'Start auction'}
            </button>
          </div>
        </form>
      )}
    </ModalShell>
  );
}
