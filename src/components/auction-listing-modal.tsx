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
import { formatCount, formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';
import { TIER_LIMITS } from '@/lib/pro';
import { AUCTION_MAX_STARTING_BID, SELLER_SHARE_PERCENT } from '@/lib/auctions';
import { WikiCard } from './wiki-card';
import { WikicoinIcon } from './wikicoin-icon';
import { ModalShell } from './modal-shell';
import { SelectMenu } from './select-menu';
import { useToast } from './toast-provider';
import { usePlayer } from './player-provider';

const DURATION_OPTIONS = [
  { hours: 1, label: '1 hour' },
  { hours: 12, label: '12 hours' },
  { hours: 24, label: '1 day' },
  { hours: 72, label: '3 days' },
] as const;
const EMPTY_LISTED: ReadonlySet<string> = new Set();

// ---------------------------------------------------------------------------
// Create-listing modal
// ---------------------------------------------------------------------------

export function AuctionListingModal({
  listedCopyIds = EMPTY_LISTED,
  initialCard,
  initialPrice,
  activeCount,
  maxActive,
  onClose,
  onCreated,
  onChooseAnother,
}: {
  listedCopyIds?: ReadonlySet<string>;
  initialCard?: DisplayCard;
  /** The starting price of its last lot, when a card is listed again. */
  initialPrice?: number;
  activeCount?: number;
  maxActive?: number;
  onClose: () => void;
  onCreated: () => void;
  onChooseAnother?: () => void;
}) {
  const [cards, setCards] = useState<CollectionCard[] | null>(null);
  const [isLoadingCards, setIsLoadingCards] = useState(true);
  const [selectedId, setSelectedId] = useState('');
  const [startingBid, setStartingBid] = useState(String(initialPrice ?? 10));
  const [durationHours, setDurationHours] = useState<number>(24);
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
  const listingsFull = (activeCount ?? contextActiveCount ?? 0) >= listingLimit;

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

  const suggestedPrice = averageSale?.count
    ? Math.min(AUCTION_MAX_STARTING_BID, Math.max(1, Math.round(averageSale.average)))
    : null;

  // Duplicate copies read `#n` so sister instances are distinguishable.
  const copyTagFor = useMemo(
    () => copyTags((cards ?? []).map((card) => ({ userCardId: card.userCardId, cardId: card.id }))),
    [cards],
  );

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
    setIsSubmitting(true);
    setFeedback(null);
    try {
      await createAuction({
        userCardId: selectedId,
        startingBid: bid,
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
    <ModalShell title="Sell a card" onClose={onClose} wide>
      {isLoadingCards ? (
        <p className="flex items-center justify-center gap-2 py-8 text-sm text-ink-muted">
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
          <p className="text-xs text-ink-muted">
            Remove a card from favorites and make sure it is not committed to an auction, trade, or
            battle.{' '}
            <Link href="/pack" className="text-ink-accent hover:underline">
              Open a pack
            </Link>{' '}
            to get more cards.
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-surface-border bg-surface-sunken px-3 py-2">
            <div className="min-w-0 flex-[1_1_9rem]">
              <p className="text-xs text-ink-muted">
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

          <div className="grid grid-cols-[112px_minmax(0,1fr)] items-center gap-4 rounded-2xl border border-surface-border bg-surface-sunken p-3 sm:grid-cols-[140px_minmax(0,1fr)] sm:p-4">
            <div className="mx-auto w-28 sm:w-36">
              {selectedCard ? (
                <WikiCard card={selectedCard} interactive={false} size="md" action={null} />
              ) : (
                <div className="aspect-[5/7] rounded-xl border border-surface-border bg-black/20" />
              )}
            </div>
            <div className="min-w-0 space-y-3">
              <div className="space-y-3">
                <div className="min-w-0">
                  <p className="truncate text-lg font-bold text-ink">
                    {selectedCard?.displayTitle ?? 'Choose a card'}
                  </p>
                  {selectedCard ? (
                    <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-ink-muted">
                      {selectedCard.rarityLabel}
                      {copyTagFor.get(selectedCard.userCardId)
                        ? ` · Copy ${copyTagFor.get(selectedCard.userCardId)}`
                        : ''}
                    </p>
                  ) : null}
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-ink-muted">
                    Average sale
                  </p>
                  <p className="mt-0.5 flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300">
                    {averageSale?.count ? <WikicoinIcon className="h-4 w-4" aria-hidden /> : null}
                    {averageLoading
                      ? 'Loading…'
                      : averageFailed
                        ? 'Unavailable'
                        : averageSale?.count
                          ? formatNumber(averageSale.average)
                          : 'No sales yet'}
                  </p>
                  {averageSale?.count ? (
                    <p className="text-[11px] text-ink-muted">
                      From {formatCount(averageSale.count, 'completed sale')}
                    </p>
                  ) : null}
                </div>
              </div>
              {onChooseAnother ? (
                <button
                  type="button"
                  className="text-left text-sm font-medium text-ink-accent hover:underline"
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
                  <SelectMenu
                    id="listing-card"
                    label="Choose a card"
                    value={selectedId}
                    onChange={setSelectedId}
                    options={listable.map((card) => {
                      const tag = copyTagFor.get(card.userCardId);
                      return {
                        value: card.userCardId,
                        label: `${card.displayTitle}${tag ? ` · ${tag}` : ''} · ${card.rarityLabel}`,
                      };
                    })}
                  />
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
            <div className="grid grid-cols-[44px_minmax(0,1fr)_44px] overflow-hidden rounded-xl border border-surface-border bg-surface-sunken">
              <button
                type="button"
                aria-label="Decrease starting price"
                onClick={() =>
                  setStartingBid((value) =>
                    String(Math.max(1, (Number.parseInt(value, 10) || 1) - 1)),
                  )
                }
                className="border-r border-surface-border text-lg text-ink-muted hover:bg-black/5 dark:hover:bg-white/5"
              >
                −
              </button>
              {/* The field is as wide as its number, so the coin stays beside it: tap anywhere to type. */}
              <label
                htmlFor="listing-bid"
                className="flex cursor-text items-center justify-center gap-1.5 px-3"
              >
                <WikicoinIcon className="h-4 w-4 shrink-0" aria-hidden />
                <input
                  id="listing-bid"
                  type="number"
                  min={1}
                  max={AUCTION_MAX_STARTING_BID}
                  step={1}
                  value={startingBid}
                  onChange={(event) => setStartingBid(event.target.value)}
                  style={{ width: `${Math.max(startingBid.length, 1) + 0.5}ch` }}
                  className="min-w-0 bg-transparent py-2.5 text-lg font-semibold tabular-nums text-ink [appearance:textfield] focus:outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
              </label>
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
                className="border-l border-surface-border text-lg text-ink-muted hover:bg-black/5 dark:hover:bg-white/5"
              >
                +
              </button>
            </div>
            <div className="mt-1 flex min-h-8 items-center justify-between gap-3">
              <p className="text-xs text-ink-muted">
                From 1 to {formatWikicoins(AUCTION_MAX_STARTING_BID)}. You receive{' '}
                {SELLER_SHARE_PERCENT}% of the final price.
              </p>
              {suggestedPrice !== null && startingBid !== String(suggestedPrice) ? (
                <button
                  type="button"
                  onClick={() => setStartingBid(String(suggestedPrice))}
                  className="btn-ghost shrink-0 !px-3 !py-1 text-xs"
                >
                  Use average: {formatNumber(suggestedPrice)}
                </button>
              ) : null}
            </div>
          </div>

          <div>
            <p className="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Auction duration
            </p>
            <div
              className="grid grid-cols-4 gap-1 sm:gap-2"
              role="group"
              aria-label="Auction duration"
            >
              {DURATION_OPTIONS.map(({ hours, label }) => (
                <button
                  key={hours}
                  type="button"
                  aria-pressed={durationHours === hours}
                  onClick={() => setDurationHours(hours)}
                  className={cn(
                    'whitespace-nowrap rounded-full border px-0.5 py-1.5 text-center text-xs transition-colors min-[380px]:text-[13px] sm:px-3 sm:text-sm',
                    durationHours === hours
                      ? 'border-emerald-400 bg-emerald-400 text-slate-950'
                      : 'border-surface-border text-ink-muted hover:border-slate-500 hover:text-ink',
                  )}
                >
                  {label}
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
              disabled={isSubmitting || !selectedCard || listingsFull}
              className="btn-primary w-full justify-center whitespace-nowrap max-sm:px-2"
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
