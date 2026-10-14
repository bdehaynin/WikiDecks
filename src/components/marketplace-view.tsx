'use client';

/**
 * components/marketplace-view.tsx
 * ---------------------------------------------------------------------------
 * The auction house: active listings, bidding, selling and market analytics.
 *
 * ## Data flow
 *
 * Everything is read fresh from the API on mount and after every mutation -
 * bids move coins, so a cached board could show a price that no longer wins.
 * Expired auctions are settled opportunistically on page load (`POST
 * /api/auctions/settle` with no id): settlement is permissionless and
 * idempotent, which keeps the board fresh without a cron job.
 *
 * ## No analytics strip
 *
 * The auction house is a trading floor, not a dashboard: the page shows
 * live listings, bids and the sell flow, and nothing derived from realised
 * sales. Per-auction price history still lives behind the details modal
 * for PRO members (see `CardDetailsModal`), but the page itself carries no
 * summary tiles, no averages and no upgrade teaser.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  ChartColumn,
  Gavel,
  Loader2,
  LogIn,
  Plus,
  Search,
  Store,
  Timer,
  Trophy,
  X,
} from 'lucide-react';

import {
  ApiError,
  buyoutAuction,
  cancelAuction,
  createAuction,
  errorMessage,
  getCollection,
  getAverageSalePrice,
  getMarketHistory,
  getMyBids,
  listAuctions,
  placeAuctionBid,
  settleAuctions,
  toDisplayCardFromAuctionCard,
  type AuctionListing,
  type CollectionCard,
  type MyBid,
  type MyBidsResult,
  type PriceHistory,
} from '@/lib/api-client';
import { minNextBid } from '@/lib/auctions';
import { copyTags } from '@/lib/collection-groups';
import { TIER_LIMITS } from '@/lib/pro';
import { RARITY_CODES, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { RarityFilters } from './rarity-filters';
import type { DisplayCard } from '@/lib/card-types';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { PLAYER_AUCTION_SALE_EVENT, usePlayer } from './player-provider';
import { WikiCard } from './wiki-card';
import { CardDetailsModal } from './cards/card-details-modal';
import { useToast } from './toast-provider';
import { WikicoinIcon } from './wikicoin-icon';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { ModalShell } from './modal-shell';
import { EmptyState } from './empty-state';

/** Re-render countdowns this often; bidding itself always re-fetches. */
const COUNTDOWN_TICK_MS = 20_000;
const DURATION_OPTIONS = [24, 48, 72, 168] as const;

function timeLeft(expiresAt: string, now: number): string {
  const ms = new Date(expiresAt).getTime() - now;
  if (Number.isNaN(ms) || ms <= 0) return 'Ended';
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) {
    const seconds = Math.floor((ms % 60_000) / 1000);
    return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/**
 * Settled auctions I won: the hammer fell my way (sold/completed with my
 * bid standing). Everything else settled lands in History.
 */
function wonBids(bids: { active: MyBid[]; history: MyBid[] } | null): MyBid[] {
  if (!bids) return [];
  return bids.history.filter(
    (bid) => bid.winning && (bid.status === 'SOLD' || bid.status === 'COMPLETED'),
  );
}

/**
 * A bid row as a full card face: artwork, lead text, stats and rarity
 * treatment, so every bids section shows cards - never text rows.
 */
function myBidFace(bid: MyBid): DisplayCard {
  const card = bid.card;
  return {
    id: card.id,
    wikiTitle: card.wikiTitle,
    displayTitle: card.displayTitle,
    snippet: card.snippet,
    extract: card.extract,
    imageUrl: card.imageUrl,
    rarity: card.rarity as RarityTier,
    rarityLabel: card.rarityLabel,
    raritySlug: RARITY_SLUGS[card.rarity as RarityTier],
    atk: card.atk,
    def: card.def,
    power: card.power,
    pageviews: card.pageviews,
    categories: card.categories,
    pageUrl: card.pageUrl ?? `https://en.wikipedia.org/wiki/${card.wikiTitle.replace(/ /g, '_')}`,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
    isSensitive: card.isSensitive,
  };
}

/**
 * Adapt a bids-dashboard row to the shape `BidModal` edits.
 *
 * Only the modal consumes this: it reads the id, prices, bids and display
 * title, and re-fetches the board after bidding. The catalogue placeholders
 * below (wiki title, snippet, slug) never render - the modal shows no card
 * artwork - so they are filled from the display title rather than fetched.
 */
function myBidToListing(bid: MyBid): AuctionListing {
  return {
    id: bid.auctionId,
    status: bid.status,
    userCardId: '',
    startingBid: bid.startingBid,
    buyoutPrice: bid.buyoutPrice,
    currentBid: bid.currentBid,
    highestBidderId: bid.highestBidderId,
    highestBidder: null,
    expiresAt: bid.expiresAt,
    createdAt: bid.expiresAt,
    bidsCount: bid.bidsCount,
    seller: bid.seller,
    isSeller: false,
    isHighestBidder: bid.winning,
    card: {
      id: bid.card.id,
      wikiTitle: bid.card.displayTitle,
      displayTitle: bid.card.displayTitle,
      snippet: '',
      imageUrl: bid.card.imageUrl,
      rarity: bid.card.rarity as RarityTier,
      rarityLabel: bid.card.rarityLabel,
      raritySlug: '',
      atk: bid.card.atk,
      def: bid.card.def,
      power: bid.card.power,
      pageviews: 0,
    },
  };
}

export function MarketplaceView() {
  const { data: session, status } = useSession();
  const { coins, setCoins, isPro } = usePlayer();
  const setCoinsRef = useRef(setCoins);
  setCoinsRef.current = setCoins;

  const [auctions, setAuctions] = useState<AuctionListing[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const [rarity, setRarity] = useState<RarityTier | null>(null);
  const [sort, setSort] = useState<'ending' | 'recent' | 'lowest' | 'highest'>('ending');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search);

  const [bidTarget, setBidTarget] = useState<AuctionListing | null>(null);
  const [details, setDetails] = useState<AuctionListing | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [tab, setTab] = useState<'market' | 'listings' | 'bids' | 'won' | 'history'>('market');
  const [listingView, setListingView] = useState<'active' | 'sales'>('active');

  const [myListings, setMyListings] = useState<AuctionListing[]>([]);
  const [pastSales, setPastSales] = useState<AuctionListing[] | null>(null);
  const [listingsLoading, setListingsLoading] = useState(false);
  const [salesLoading, setSalesLoading] = useState(false);
  const [bids, setBids] = useState<MyBidsResult | null>(null);
  const [bidsLoading, setBidsLoading] = useState(false);
  const [activeBidsLoadingMore, setActiveBidsLoadingMore] = useState(false);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);

  const isSignedIn = Boolean(session?.user);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      // Settle first so expired listings clear before the board renders.
      // A failure here is non-fatal: the listing query still works.
      try {
        const settled = await settleAuctions();
        if (settled.count > 0 && isSignedIn) {
          const balance = await getCollection({ limit: 1 });
          setCoinsRef.current(balance.coins);
        }
      } catch {
        /* offline or anonymous - the board below matters more */
      }
      const board = await listAuctions({ rarity, sort, q: debouncedSearch, limit: 60 });
      setAuctions(board.auctions);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not load the auction house.'));
    } finally {
      setIsLoading(false);
    }
  }, [rarity, sort, debouncedSearch, isSignedIn]);

  useEffect(() => {
    setIsLoading(true);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), COUNTDOWN_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const listedCopyIds = useMemo(() => new Set(auctions.map((a) => a.userCardId)), [auctions]);
  const { notify } = useToast();

  const refreshListings = useCallback(async () => {
    setListingsLoading(true);
    try {
      try {
        const settled = await settleAuctions();
        if (settled.count > 0) {
          const balance = await getCollection({ limit: 1 });
          setCoinsRef.current(balance.coins);
        }
      } catch {
        // Listing data remains useful when settlement or balance sync is unavailable.
      }
      const board = await listAuctions({ mine: true, sort: 'ending', limit: 60 });
      setMyListings(board.auctions);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load your listings.'));
    } finally {
      setListingsLoading(false);
    }
  }, [notify]);

  const refreshPastSales = useCallback(async () => {
    setSalesLoading(true);
    try {
      const board = await listAuctions({ mine: true, pastSales: true, limit: 60 });
      setPastSales(board.auctions);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load your past sales.'));
    } finally {
      setSalesLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    const refreshSalesOnNotification = () => {
      void refreshPastSales();
      void refreshListings();
    };
    window.addEventListener(PLAYER_AUCTION_SALE_EVENT, refreshSalesOnNotification);
    return () => window.removeEventListener(PLAYER_AUCTION_SALE_EVENT, refreshSalesOnNotification);
  }, [refreshPastSales, refreshListings]);

  const refreshBids = useCallback(async () => {
    setBidsLoading(true);
    try {
      setBids(await getMyBids());
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load your bids.'));
    } finally {
      setBidsLoading(false);
    }
  }, [notify]);

  const loadMoreHistory = useCallback(async () => {
    if (!bids?.historyCursor || historyLoadingMore) return;
    setHistoryLoadingMore(true);
    try {
      const page = await getMyBids({ history: bids.historyCursor });
      setBids((current) =>
        current
          ? {
              ...page,
              active: current.active,
              activeCursor: current.activeCursor,
              history: [...current.history, ...page.history],
            }
          : page,
      );
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load older auction history.'));
    } finally {
      setHistoryLoadingMore(false);
    }
  }, [bids?.historyCursor, historyLoadingMore, notify]);

  const loadMoreActiveBids = useCallback(async () => {
    if (!bids?.activeCursor || activeBidsLoadingMore) return;
    setActiveBidsLoadingMore(true);
    try {
      const page = await getMyBids({ active: bids.activeCursor });
      setBids((current) =>
        current
          ? {
              ...page,
              active: [...current.active, ...page.active],
              history: current.history,
              historyCursor: current.historyCursor,
            }
          : page,
      );
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load older active bids.'));
    } finally {
      setActiveBidsLoadingMore(false);
    }
  }, [activeBidsLoadingMore, bids?.activeCursor, notify]);

  // Opening a tab lazily loads its data once; bidding refreshes the board
  // and the bids dashboard together, so every section stays current with
  // no manual refresh control.
  useEffect(() => {
    if (tab === 'listings' && listingView === 'active') void refreshListings();
    if (tab === 'listings' && listingView === 'sales') void refreshPastSales();
    if ((tab === 'bids' || tab === 'won' || tab === 'history') && bids === null && !bidsLoading)
      void refreshBids();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, listingView]);

  const cancelListing = useCallback(
    async (auctionId: string) => {
      try {
        await cancelAuction(auctionId);
        notify('Listing cancelled.', 'success');
        await Promise.all([refresh(), refreshListings()]);
      } catch (cause) {
        const message = errorMessage(cause, 'Could not cancel the listing.');
        setError(message);
        notify(message);
      }
    },
    [refresh, refreshListings, notify],
  );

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
        <Store className="h-10 w-10 text-slate-600" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-white">Sign in to enter the auction house</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">
            Auctions, bidding and market history live on your account.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/login?callbackUrl=/auctions" className="btn-primary">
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
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-400 px-5 text-sm font-bold text-emerald-950 shadow-[0_8px_24px_-12px_rgba(52,211,153,0.75)] transition hover:-translate-y-0.5 hover:from-emerald-300 hover:to-teal-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200 focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
        >
          <Plus className="h-4 w-4" aria-hidden />
          Sell a card
        </button>
      </div>
      <div
        className="flex gap-1 overflow-x-auto rounded-xl bg-surface-sunken p-1 ring-1 ring-surface-border"
        role="tablist"
        aria-label="Auction sections"
      >
        <SectionTab active={tab === 'market'} onClick={() => setTab('market')} label="Market" />
        <SectionTab
          active={tab === 'listings'}
          onClick={() => setTab('listings')}
          label={`My listings (${myListings.length}/${isPro ? TIER_LIMITS.PRO.maxActiveAuctions : TIER_LIMITS.FREE.maxActiveAuctions})`}
        />
        <SectionTab
          active={tab === 'bids'}
          onClick={() => setTab('bids')}
          label={`My bids (${bids?.activeCount ?? 0})`}
        />
        <SectionTab
          active={tab === 'won'}
          onClick={() => setTab('won')}
          label={`Won (${bids?.wonCount ?? 0})`}
        />
        <SectionTab
          active={tab === 'history'}
          onClick={() => setTab('history')}
          label={`History (${bids?.historyCount ?? 0})`}
        />
      </div>

      {tab === 'market' ? (
        <>
          {/* ---------------------------------------------------------- Toolbar */}
          <div className="panel flex flex-wrap items-end gap-3 p-4">
            <div className="min-w-[13rem] flex-1">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                  aria-hidden
                />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search auctions"
                  aria-label="Search auctions"
                  className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
            </div>

            <RarityFilters
              selected={new Set(rarity ? [rarity] : [])}
              onToggle={(tier) => setRarity(rarity === tier ? null : tier)}
              onClear={() => setRarity(null)}
              label="Filter by rarity"
            />

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <select
                value={sort}
                onChange={(event) =>
                  setSort(event.target.value as 'ending' | 'recent' | 'lowest' | 'highest')
                }
                className="rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                aria-label="Sort auctions"
              >
                <option value="ending">Ending soon</option>
                <option value="recent">Recently listed</option>
                <option value="lowest">Lowest bid</option>
                <option value="highest">Highest bid</option>
              </select>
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

          {/* -------------------------------------------------------------- Grid */}
          {isLoading && auctions.length === 0 ? (
            <div className="panel flex h-48 items-center justify-center" aria-busy="true">
              <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
              <span className="sr-only">Loading auctions</span>
            </div>
          ) : auctions.length > 0 ? (
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {auctions.map((auction) => (
                <li key={auction.id} className="flex flex-col gap-2">
                  <WikiCard
                    card={toDisplayCardFromAuctionCard(auction.card)}
                    onSelect={() => setDetails(auction)}
                  />
                  <AuctionMeta
                    auction={auction}
                    now={now}
                    onBid={() => setBidTarget(auction)}
                    onCancel={() => void cancelListing(auction.id)}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              icon={<Gavel className="h-9 w-9 text-slate-600" aria-hidden />}
              title="No auctions right now"
              description="Be the first to list a card - every auction starts below."
            />
          )}
        </>
      ) : null}

      {tab === 'listings' ? (
        <MyListingsPanel
          listings={myListings}
          pastSales={pastSales ?? []}
          view={listingView}
          onViewChange={setListingView}
          salesLoading={salesLoading}
          isLoading={listingsLoading}
          now={now}
          onRefresh={() => void refreshListings()}
          onRefreshSales={() => void refreshPastSales()}
          onCancel={(id) => void cancelListing(id)}
          onOpenDetails={setDetails}
        />
      ) : null}

      {tab === 'bids' ? (
        <LiveBidsSection
          bids={bids?.active ?? null}
          isLoading={bidsLoading}
          hasMore={Boolean(bids?.activeCursor)}
          isLoadingMore={activeBidsLoadingMore}
          onLoadMore={() => void loadMoreActiveBids()}
          now={now}
          onOpenBid={(bid) => setBidTarget(myBidToListing(bid))}
        />
      ) : null}

      {tab === 'won' ? (
        <WonBidsSection
          bids={bids === null ? null : wonBids(bids)}
          isLoading={bidsLoading}
          hasMore={Boolean(bids?.historyCursor)}
          isLoadingMore={historyLoadingMore}
          onLoadMore={() => void loadMoreHistory()}
          onOpenDetails={(bid) => setDetails(myBidToListing(bid))}
        />
      ) : null}

      {tab === 'history' ? (
        <BidHistorySection
          bids={bids?.history ?? null}
          isLoading={bidsLoading}
          hasMore={Boolean(bids?.historyCursor)}
          isLoadingMore={historyLoadingMore}
          onLoadMore={() => void loadMoreHistory()}
          onOpenDetails={(bid) => setDetails(myBidToListing(bid))}
        />
      ) : null}

      {bidTarget ? (
        <BidModal
          auction={bidTarget}
          balance={coins}
          isPro={isPro}
          onClose={() => setBidTarget(null)}
          onBid={(next) => {
            setBidTarget(next);
            void refresh();
            void refreshBids();
          }}
          onBalance={setCoins}
        />
      ) : null}

      {details ? (
        <CardDetailsModal
          card={toDisplayCardFromAuctionCard(details.card)}
          // Listings predate the favorite lock and never carry the star:
          // escrow (`inAuction`) already gates these rows.
          owner={
            details.isSeller
              ? { userCardId: details.userCardId, inAuction: true, isFavorite: false }
              : null
          }
          auctionId={details.id}
          isPro={isPro}
          notify={notify}
          onClose={() => setDetails(null)}
          onChanged={() => {
            void refresh();
            void refreshListings();
          }}
        />
      ) : null}

      {showCreate ? (
        <CreateListingModal
          listedCopyIds={listedCopyIds}
          activeCount={myListings.length}
          maxActive={isPro ? TIER_LIMITS.PRO.maxActiveAuctions : TIER_LIMITS.FREE.maxActiveAuctions}
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false);
            setIsLoading(true);
            void refresh();
          }}
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Board pieces
// ---------------------------------------------------------------------------

function SectionTab({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        'flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors',
        active ? 'bg-surface-raised text-white shadow' : 'text-slate-400 hover:text-slate-200',
      )}
    >
      {label}
    </button>
  );
}

/** Compact rarity code chip (C, PC, R, SR, UR, L) for auction rows. */
function RarityCode({ code }: { code: string }) {
  return (
    <span
      className="rounded bg-surface-sunken px-1.5 py-px font-mono text-[10px] font-bold tabular-nums text-slate-300 ring-1 ring-inset ring-surface-border"
      title={`Rarity ${code}`}
    >
      {code}
    </span>
  );
}

function AuctionMeta({
  auction,
  now,
  onBid,
  onCancel,
}: {
  auction: AuctionListing;
  now: number;
  onBid: () => void;
  onCancel: () => void;
}) {
  const hasBids = auction.currentBid > 0;
  return (
    <div className="panel space-y-2 p-3">
      <div className="flex items-center justify-between text-sm">
        <span className="inline-flex items-center gap-1.5 text-slate-400">
          <Timer className="h-3.5 w-3.5" aria-hidden />
          <span className="font-mono tabular-nums text-slate-200">
            {timeLeft(auction.expiresAt, now)}
          </span>
        </span>
        <span className="text-xs text-slate-500">
          {auction.bidsCount} bid{auction.bidsCount === 1 ? '' : 's'}
        </span>
      </div>

      <div className="flex items-baseline justify-between">
        <span className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-slate-500">
          {hasBids ? 'Current bid' : 'Starting at'}
          <RarityCode code={RARITY_CODES[auction.card.rarity as RarityTier]} />
        </span>
        <span className="inline-flex items-center gap-1 font-mono text-lg font-semibold tabular-nums text-amber-300">
          <WikicoinIcon />
          {formatNumber(hasBids ? auction.currentBid : auction.startingBid)}
        </span>
      </div>

      {auction.isHighestBidder ? (
        <p className="rounded-lg bg-emerald-500/10 px-2 py-1 text-center text-xs font-medium text-emerald-300 ring-1 ring-inset ring-emerald-500/30">
          You hold the highest bid
        </p>
      ) : (
        <p className="truncate text-center text-xs text-slate-500">
          Listed by <span className="text-slate-300">{auction.seller.username}</span>
          {auction.highestBidder ? (
            <>
              {' '}
              · top bid <span className="text-slate-300">{auction.highestBidder.username}</span>
            </>
          ) : null}
        </p>
      )}

      {auction.buyoutPrice ? (
        <p className="flex items-center justify-between rounded-lg bg-surface-sunken px-2 py-1 text-xs ring-1 ring-surface-border">
          <span className="uppercase tracking-wider text-slate-500">Buy now</span>
          <span className="inline-flex items-center gap-1 font-mono font-semibold tabular-nums text-amber-300">
            <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
            {formatNumber(auction.buyoutPrice)}
          </span>
        </p>
      ) : null}

      <div className="flex gap-2">
        {auction.isSeller ? (
          !hasBids ? (
            <button type="button" onClick={onCancel} className="btn-ghost flex-1">
              <X className="h-4 w-4" aria-hidden />
              Cancel listing
            </button>
          ) : (
            <p className="flex-1 rounded-lg bg-surface-sunken px-3 py-2 text-center text-xs text-slate-500">
              Your listing - settles when the clock runs out
            </p>
          )
        ) : (
          <button type="button" onClick={onBid} className="btn-primary flex-1">
            <Gavel className="h-4 w-4" aria-hidden />
            {auction.buyoutPrice ? 'Bid / Buy' : hasBids ? 'Bid' : 'Place opening bid'}
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// My active listings and completed sales
// ---------------------------------------------------------------------------

function MyListingsPanel({
  listings,
  pastSales,
  view,
  onViewChange,
  salesLoading,
  isLoading,
  now,
  onRefresh,
  onRefreshSales,
  onCancel,
  onOpenDetails,
}: {
  listings: AuctionListing[];
  pastSales: AuctionListing[];
  view: 'active' | 'sales';
  onViewChange: (view: 'active' | 'sales') => void;
  salesLoading: boolean;
  isLoading: boolean;
  now: number;
  onRefresh: () => void;
  onRefreshSales: () => void;
  onCancel: (auctionId: string) => void;
  onOpenDetails: (auction: AuctionListing) => void;
}) {
  const showingSales = view === 'sales';
  const refreshing = showingSales ? salesLoading : isLoading;
  const refresh = showingSales ? onRefreshSales : onRefresh;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Your listings">
        <SectionTab
          active={!showingSales}
          onClick={() => onViewChange('active')}
          label={`Active (${listings.length})`}
        />
        <SectionTab
          active={showingSales}
          onClick={() => onViewChange('sales')}
          label={`Past sales (${pastSales.length})`}
        />
      </div>
      <div className="panel flex flex-wrap items-center gap-3 p-4">
        <div className="min-w-[12rem] flex-1">
          <h2 className="text-sm font-semibold text-white">
            {showingSales ? 'Past sales' : 'Active listings'}
          </h2>
          <p className="text-xs text-slate-500">
            {showingSales
              ? 'Completed sales and the wikicoins credited to your balance.'
              : 'When a listing ends, it settles automatically and proceeds go straight to your balance.'}
          </p>
        </div>
        <button type="button" onClick={refresh} className="btn-ghost">
          Refresh
        </button>
      </div>

      {refreshing && (showingSales ? pastSales.length === 0 : listings.length === 0) ? (
        <div className="panel flex h-48 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
          <span className="sr-only">
            {showingSales ? 'Loading past sales' : 'Loading active listings'}
          </span>
        </div>
      ) : showingSales && pastSales.length > 0 ? (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {pastSales.map((auction) => (
            <li key={auction.id} className="flex flex-col gap-2">
              <WikiCard
                card={toDisplayCardFromAuctionCard(auction.card)}
                onSelect={() => onOpenDetails(auction)}
              />
              <div className="panel flex items-center justify-between gap-2 px-3 py-2 text-xs">
                <span className="text-slate-400">Sold</span>
                <span className="inline-flex items-center gap-1 font-mono font-semibold tabular-nums text-emerald-300">
                  <WikicoinIcon className="h-3.5 w-3.5" />
                  {formatNumber(auction.currentBid)}
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : !showingSales && listings.length > 0 ? (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {listings.map((auction) => (
            <li key={auction.id} className="flex flex-col gap-2">
              <WikiCard
                card={toDisplayCardFromAuctionCard(auction.card)}
                onSelect={() => onOpenDetails(auction)}
              />
              <AuctionMeta
                auction={auction}
                now={now}
                onBid={() => {}}
                onCancel={() => onCancel(auction.id)}
              />
            </li>
          ))}
        </ul>
      ) : showingSales ? (
        <EmptyState
          icon={<Trophy className="h-9 w-9 text-slate-600" aria-hidden />}
          title="No sales yet"
          description="Cards you sell will appear here, with the final price credited to your balance."
        />
      ) : (
        <EmptyState
          icon={<Store className="h-9 w-9 text-slate-600" aria-hidden />}
          title="No active listings"
          description="List a card and it will appear here until the clock runs out or you cancel it."
        />
      )}
    </div>
  );
}

function BidsLoading() {
  return (
    <div className="panel flex h-48 items-center justify-center" aria-busy="true">
      <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
      <span className="sr-only">Loading your bids</span>
    </div>
  );
}

function LiveBidsSection({
  bids,
  isLoading,
  hasMore,
  isLoadingMore,
  onLoadMore,
  now,
  onOpenBid,
}: {
  bids: MyBid[] | null;
  isLoading: boolean;
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
  now: number;
  onOpenBid: (bid: MyBid) => void;
}) {
  if (isLoading && bids === null) return <BidsLoading />;
  if ((!bids || bids.length === 0) && !hasMore) {
    return (
      <EmptyState
        icon={<Gavel className="h-9 w-9 text-slate-600" aria-hidden />}
        title="No live bids"
        description="Find a listing on the Market tab to enter escrow."
      />
    );
  }
  return (
    <div className="space-y-5">
      {bids && bids.length > 0 ? (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {bids.map((bid) => (
            <li key={bid.auctionId} className="flex flex-col gap-2">
              <WikiCard card={myBidFace(bid)} interactive={false} />
              <div className="space-y-1.5">
                <p className="truncate text-center text-xs text-slate-500">
                  Listed by <span className="text-slate-300">{bid.seller.username}</span> · ends in{' '}
                  {timeLeft(bid.expiresAt, now)}
                </p>
                <p className="text-center font-mono text-xs tabular-nums text-slate-400">
                  Standing <span className="text-amber-300">{formatNumber(bid.currentBid)}</span>
                  {' · '}Yours{' '}
                  <span className="text-slate-100">{formatNumber(bid.myBid ?? 0)}</span>
                </p>
                <p className="text-center">
                  {bid.winning ? (
                    <span className="rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 ring-1 ring-inset ring-emerald-500/30">
                      Winning
                    </span>
                  ) : (
                    <span className="rounded-full bg-red-500/10 px-2.5 py-1 text-xs font-medium text-red-300 ring-1 ring-inset ring-red-500/30">
                      Outbid
                    </span>
                  )}
                </p>
                <button type="button" onClick={() => onOpenBid(bid)} className="btn-primary w-full">
                  <Gavel className="h-4 w-4" aria-hidden />
                  {bid.buyoutPrice ? 'Bid / Buy' : 'Bid again'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-center text-sm text-slate-400">
          No bids on this page. Load older bids to continue.
        </p>
      )}
      {hasMore ? (
        <LoadOlderAuctions loading={isLoadingMore} onClick={onLoadMore} label="Load older bids" />
      ) : null}
    </div>
  );
}

function WonBidsSection({
  bids,
  isLoading,
  hasMore,
  isLoadingMore,
  onLoadMore,
  onOpenDetails,
}: {
  bids: MyBid[] | null;
  isLoading: boolean;
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
  onOpenDetails: (bid: MyBid) => void;
}) {
  if (isLoading && bids === null) return <BidsLoading />;
  if ((!bids || bids.length === 0) && !hasMore) {
    return (
      <EmptyState
        icon={<Trophy className="h-9 w-9 text-slate-600" aria-hidden />}
        title="No auction wins yet"
        description="Cards you win will show up here as soon as the auction closes."
      />
    );
  }
  return (
    <div className="space-y-5">
      {bids && bids.length > 0 ? (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {bids.map((bid) => (
            <li key={bid.auctionId} className="flex flex-col gap-2">
              <WikiCard card={myBidFace(bid)} onSelect={() => onOpenDetails(bid)} />
              <p className="text-center font-mono text-xs tabular-nums text-slate-400">
                Won for <span className="text-amber-300">{formatNumber(bid.currentBid)}</span>
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-center text-sm text-slate-400">
          No wins on this page. Load older results to continue.
        </p>
      )}
      {hasMore ? <LoadOlderAuctions loading={isLoadingMore} onClick={onLoadMore} /> : null}
    </div>
  );
}

function BidHistorySection({
  bids,
  isLoading,
  hasMore,
  isLoadingMore,
  onLoadMore,
  onOpenDetails,
}: {
  bids: MyBid[] | null;
  isLoading: boolean;
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
  onOpenDetails: (bid: MyBid) => void;
}) {
  if (isLoading && bids === null) return <BidsLoading />;
  if ((!bids || bids.length === 0) && !hasMore) {
    return (
      <EmptyState
        icon={<Timer className="h-9 w-9 text-slate-600" aria-hidden />}
        title="No auction results yet"
        description="Once an auction you bid on ends, its result and refund status will appear here."
      />
    );
  }
  return (
    <div className="space-y-5">
      {bids && bids.length > 0 ? (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {bids.map((bid) => (
            <li key={bid.auctionId} className="flex flex-col gap-2">
              <WikiCard card={myBidFace(bid)} onSelect={() => onOpenDetails(bid)} />
              <p className="flex items-center justify-center gap-2 text-xs">
                <span className="rounded-full bg-surface-raised px-2 py-0.5 text-[11px] text-slate-400 ring-1 ring-inset ring-surface-border">
                  {bid.status === 'COMPLETED' ? (bid.winning ? 'Won' : 'Lost') : bid.status}
                </span>
                <span className="font-mono tabular-nums text-slate-400">
                  {bid.currentBid > 0 ? `${formatNumber(bid.currentBid)} final` : 'no bids'}
                </span>
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-center text-sm text-slate-400">
          No entries on this page. Load older results to continue.
        </p>
      )}
      {hasMore ? <LoadOlderAuctions loading={isLoadingMore} onClick={onLoadMore} /> : null}
    </div>
  );
}

function LoadOlderAuctions({
  loading,
  onClick,
  label = 'Load older auctions',
}: {
  loading: boolean;
  onClick: () => void;
  label?: string;
}) {
  return (
    <div className="flex justify-center">
      <button type="button" className="btn-ghost" disabled={loading} onClick={onClick}>
        {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
        {loading ? 'Loading older records…' : label}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bidding modal
// ---------------------------------------------------------------------------

function BidModal({
  auction,
  balance,
  isPro,
  onClose,
  onBid,
  onBalance,
}: {
  auction: AuctionListing;
  balance: number | null;
  isPro: boolean;
  onClose: () => void;
  onBid: (next: AuctionListing) => void;
  onBalance: (coins: number) => void;
}) {
  // Same +5% raise rule as the server: the floor beats both +1 coin (so
  // penny auctions stay biddable) and +5% (so whales cannot snipe by a coin).
  const minimum = minNextBid({ startingBid: auction.startingBid, currentBid: auction.currentBid });
  const [amount, setAmount] = useState(String(minimum));
  const [maxBid, setMaxBid] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isBuyingOut, setIsBuyingOut] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'success'; text: string } | null>(
    null,
  );
  const [history, setHistory] = useState<PriceHistory | null>(null);
  const { notify } = useToast();

  // Keep the floor in step if a rival bids while the modal is open.
  useEffect(() => {
    setAmount((current) => {
      const parsed = Number.parseInt(current, 10);
      return Number.isFinite(parsed) && parsed >= minimum ? current : String(minimum);
    });
  }, [minimum]);

  useEffect(() => {
    if (!isPro) return;
    let cancelled = false;
    void getMarketHistory(auction.card.id, 10)
      .then((result) => {
        if (!cancelled) setHistory(result);
      })
      .catch(() => {
        /* a missing chart must never block bidding */
      });
    return () => {
      cancelled = true;
    };
  }, [isPro, auction.card.id]);

  async function buyout() {
    if (auction.buyoutPrice === null) return;
    setIsBuyingOut(true);
    setFeedback(null);
    try {
      const result = await buyoutAuction(auction.id);
      onBalance(result.coinsRemaining);
      const board = await listAuctions({ limit: 60 });
      // A completed buyout leaves the board: fall back to a local snapshot
      // so the parent still refreshes (same pattern as the bid flow below).
      const next = board.auctions.find((entry) => entry.id === auction.id) ?? {
        ...auction,
        currentBid: result.price,
        highestBidderId: 'you',
        bidsCount: auction.bidsCount + 1,
        isHighestBidder: true,
      };
      onBid(next);
      setFeedback({
        kind: 'success',
        text: `Bought for ${formatWikicoins(result.price)} - the card is yours. The seller received ${formatWikicoins(result.sellerReceives)} after the 5% market fee.`,
      });
      notify(
        `Bought ${auction.card.displayTitle} for ${formatWikicoins(result.price)}.`,
        'success',
      );
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.status === 402
          ? 'Not enough wikicoins for the buyout price.'
          : cause instanceof ApiError && cause.status === 410
            ? 'That auction just ended. Your wikicoins were not moved.'
            : errorMessage(cause, 'Could not complete the buyout.');
      setFeedback({ kind: 'error', text: message });
      notify(message);
    } finally {
      setIsBuyingOut(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const bid = Number.parseInt(amount, 10);
    if (!Number.isInteger(bid) || bid < minimum) {
      setFeedback({
        kind: 'error',
        text: `Your bid must be at least ${formatWikicoins(minimum)}.`,
      });
      return;
    }
    const maxRaw = maxBid.trim();
    const max = maxRaw === '' ? undefined : Number.parseInt(maxRaw, 10);
    if (max !== undefined && (!Number.isInteger(max) || max < bid)) {
      setFeedback({
        kind: 'error',
        text: 'Max bid must be a whole number at or above your bid.',
      });
      return;
    }
    setIsSubmitting(true);
    setFeedback(null);
    try {
      const result = await placeAuctionBid(auction.id, bid, max);
      onBalance(result.coinsRemaining);
      const board = await listAuctions({ limit: 60 });
      const next = board.auctions.find((entry) => entry.id === auction.id) ?? {
        ...auction,
        currentBid: result.amount,
        highestBidderId: 'you',
        bidsCount: auction.bidsCount + 1,
        isHighestBidder: true,
      };
      onBid(next);
      if (result.proxyDefended) {
        const text = `Outbid on arrival - a standing proxy holds the lead. Your ${formatWikicoins(bid)} was refunded.`;
        setFeedback({ kind: 'error', text });
        notify(text);
      } else {
        setFeedback({
          kind: 'success',
          text: `Bid of ${formatWikicoins(result.amount)} placed - you are the highest bidder. Wikicoins are held in escrow until someone outbids you.${result.extended ? ' Closing extended by a minute (anti-sniping).' : ''}`,
        });
        notify(`Bid of ${formatWikicoins(result.amount)} placed.`, 'success');
      }
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.status === 402
          ? 'Not enough wikicoins for that bid. Lower the amount or buy more wikicoins.'
          : cause instanceof ApiError && cause.status === 410
            ? 'That auction just ended. Your wikicoins were not moved.'
            : errorMessage(cause, 'Could not place the bid.');
      setFeedback({ kind: 'error', text: message });
      notify(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <ModalShell title={`Bid on ${auction.card.displayTitle}`} onClose={onClose}>
      <div className="flex items-center justify-between rounded-lg bg-surface-sunken px-3 py-2 text-sm ring-1 ring-surface-border">
        <span className="text-slate-400">
          {auction.currentBid > 0 ? 'Current bid' : 'Starting bid'}
        </span>
        <span className="inline-flex items-center gap-1 font-mono font-semibold tabular-nums text-amber-300">
          <WikicoinIcon />
          {formatNumber(auction.currentBid > 0 ? auction.currentBid : auction.startingBid)}
        </span>
      </div>

      <form onSubmit={submit} className="space-y-3">
        <div>
          <label
            htmlFor="bid-amount"
            className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
          >
            Your bid (min {formatNumber(minimum)})
          </label>
          <input
            id="bid-amount"
            type="number"
            min={minimum}
            step={1}
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 font-mono tabular-nums text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <p className="mt-1 text-xs text-slate-500">
            Balance: {balance === null ? '-' : formatWikicoins(balance)} · bids are held in escrow
            and refunded automatically when you are outbid.
          </p>
        </div>

        <div>
          <label
            htmlFor="bid-max"
            className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
          >
            Max bid (optional proxy)
          </label>
          <input
            id="bid-max"
            type="number"
            min={minimum}
            step={1}
            value={maxBid}
            onChange={(event) => setMaxBid(event.target.value)}
            placeholder={`At least ${formatNumber(minimum)}`}
            className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 font-mono tabular-nums text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <p className="mt-1 text-xs text-slate-500">
            Auto-defends later bids up to this ceiling; you only ever pay the minimum to lead.
          </p>
        </div>

        {feedback ? (
          <p
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={
              feedback.kind === 'error'
                ? 'rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200'
                : 'rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200'
            }
          >
            {feedback.text}
          </p>
        ) : null}

        <button type="submit" disabled={isSubmitting} className="btn-primary w-full">
          {isSubmitting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <WikicoinIcon />
          )}
          {isSubmitting ? 'Placing bid…' : `Bid ${amount || minimum} wikicoins`}
        </button>
      </form>

      {auction.buyoutPrice !== null ? (
        <div className="space-y-2 rounded-lg bg-surface-sunken p-3 ring-1 ring-surface-border">
          <div className="flex items-center justify-between text-sm">
            <span className="text-slate-400">…or skip the bidding war</span>
            <span className="inline-flex items-center gap-1 font-mono font-semibold tabular-nums text-amber-300">
              <WikicoinIcon />
              {formatNumber(auction.buyoutPrice)}
            </span>
          </div>
          <button
            type="button"
            disabled={isBuyingOut}
            onClick={() => void buyout()}
            className="btn-ghost w-full"
          >
            {isBuyingOut ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <WikicoinIcon />
            )}
            {isBuyingOut ? 'Buying…' : `Buy now for ${formatWikicoins(auction.buyoutPrice)}`}
          </button>
          <p className="text-center text-[11px] text-slate-500">
            Instant transfer - no waiting for the clock, no fee for you.
          </p>
        </div>
      ) : null}

      {isPro ? (
        <PriceHistoryBlock history={history} />
      ) : (
        <p className="rounded-lg bg-surface-sunken px-3 py-2 text-center text-xs text-slate-500 ring-1 ring-surface-border">
          <Link href="/pro" className="font-medium text-amber-300 hover:text-amber-200">
            PRO members
          </Link>{' '}
          see this card&apos;s realised sale prices here before bidding.
        </p>
      )}
    </ModalShell>
  );
}

function PriceHistoryBlock({ history }: { history: PriceHistory | null }) {
  if (!history) {
    return (
      <p className="flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        Loading realised prices…
      </p>
    );
  }
  if (history.points.length === 0) {
    return (
      <p className="text-center text-xs text-slate-500">
        No recorded sales for this card yet - your bid would set the market.
      </p>
    );
  }
  const max = Math.max(...history.points.map((point) => point.price));
  return (
    <div>
      <h3 className="mb-2 inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400">
        <ChartColumn className="h-3.5 w-3.5" aria-hidden />
        Last {history.points.length} sales · avg {formatNumber(history.stats.avgSold)}
      </h3>
      <ul className="space-y-1.5">
        {history.points.map((point) => (
          <li key={`${point.soldAt}-${point.price}`} className="flex items-center gap-2 text-xs">
            <span className="w-16 shrink-0 font-mono tabular-nums text-amber-300">
              {formatNumber(point.price)}
            </span>
            <span
              className="h-2.5 rounded bg-blue-500/60"
              style={{ width: `${Math.max(4, Math.round((point.price / max) * 100))}%` }}
            />
            <span className="shrink-0 text-slate-500">
              {new Date(point.soldAt).toLocaleDateString()}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Create-listing modal
// ---------------------------------------------------------------------------

function CreateListingModal({
  listedCopyIds,
  activeCount,
  maxActive,
  onClose,
  onCreated,
}: {
  listedCopyIds: Set<string>;
  activeCount: number;
  maxActive: number;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [cards, setCards] = useState<CollectionCard[] | null>(null);
  const [isLoadingCards, setIsLoadingCards] = useState(true);
  const [selectedId, setSelectedId] = useState('');
  const [startingBid, setStartingBid] = useState('50');
  const [buyout, setBuyout] = useState('');
  const [durationHours, setDurationHours] = useState<number>(72);
  const [averageSale, setAverageSale] = useState<{ average: number; count: number } | null>(null);
  const [averageLoading, setAverageLoading] = useState(false);
  const [showBuyout, setShowBuyout] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { notify } = useToast();

  useEffect(() => {
    let cancelled = false;
    void getCollection({ limit: 200 })
      .then((result) => {
        if (!cancelled) {
          setCards(result.cards);
          const first = result.cards.find((card) => !listedCopyIds.has(card.userCardId));
          if (first) setSelectedId(first.userCardId);
        }
      })
      .catch(() => {
        if (!cancelled) setCards([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingCards(false);
      });
    return () => {
      cancelled = true;
    };
    // `listedCopyIds` is a snapshot of the board when the modal opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Eligible means owned AND out of escrow: the `inAuction` flag is the
  // source of truth, with the board snapshot as a belt-and-braces fallback
  // for listings created moments ago on another device.
  const listable = (cards ?? []).filter(
    (card) => !card.inAuction && !listedCopyIds.has(card.userCardId),
  );
  const selectedCard = listable.find((card) => card.userCardId === selectedId) ?? null;
  const selectedCardId = selectedCard?.id ?? null;
  useEffect(() => {
    let cancelled = false;
    setAverageSale(null);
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
        if (!cancelled) setAverageSale(null);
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

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const bid = Number.parseInt(startingBid, 10);
    if (!selectedId) {
      setFeedback('Pick a card from your collection first.');
      return;
    }
    if (!Number.isInteger(bid) || bid < 1) {
      setFeedback('The starting bid must be at least 1 coin.');
      return;
    }
    let buyoutPrice: number | null = null;
    if (buyout.trim() !== '') {
      const parsed = Number.parseInt(buyout, 10);
      if (!Number.isInteger(parsed) || parsed <= bid) {
        setFeedback('The buyout price must be above the starting bid (or left empty).');
        return;
      }
      buyoutPrice = parsed;
    }
    setIsSubmitting(true);
    setFeedback(null);
    try {
      await createAuction({ userCardId: selectedId, startingBid: bid, buyoutPrice, durationHours });
      notify('Auction listed. Good luck, seller.', 'success');
      onCreated();
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.status === 403
          ? `${cause.message} Upgrade to PRO for more listing slots.`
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
      ) : listable.length === 0 ? (
        <div className="space-y-3 py-4 text-center">
          <p className="text-sm text-slate-300">Nothing available to list.</p>
          <p className="text-xs text-slate-500">
            Every card you own is already on the block - or your collection is empty.{' '}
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
              <p className="font-semibold text-white">Put a card up for auction</p>
              <p className="mt-0.5 text-xs text-slate-400">
                Your card stays reserved until the auction ends.
              </p>
            </div>
            <span className="shrink-0 text-xs text-slate-400">
              Active listings:{' '}
              <span className="font-semibold text-slate-200">
                {activeCount}/{maxActive}
              </span>
            </span>
          </div>

          <div className="grid gap-4 rounded-2xl border border-surface-border bg-surface-sunken p-3 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-center sm:p-4">
            <div className="mx-auto w-32 sm:w-36">
              {selectedCard ? (
                <WikiCard card={selectedCard} interactive={false} size="md" />
              ) : (
                <div className="aspect-[5/7] rounded-xl border border-surface-border bg-black/20" />
              )}
            </div>
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-lg font-bold text-white">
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
                  <p className="mt-0.5 flex items-center justify-end gap-1 font-semibold text-emerald-300">
                    {averageLoading
                      ? 'Loading…'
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
              <div>
                <label
                  id="listing-card-label"
                  htmlFor="listing-card"
                  className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
                >
                  Choose a card ({listable.length} available)
                </label>
                <select
                  id="listing-card"
                  value={selectedId}
                  onChange={(event) => setSelectedId(event.target.value)}
                  className="w-full rounded-lg border border-surface-border bg-surface-raised px-3 py-2.5 text-sm text-slate-100 focus:border-emerald-400 focus:outline-none focus:ring-1 focus:ring-emerald-400"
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
            </div>
          </div>

          <div>
            <label
              htmlFor="listing-bid"
              className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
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
                className="border-r border-surface-border text-lg text-slate-400 hover:bg-white/5"
              >
                −
              </button>
              <div className="flex items-center justify-center gap-2 px-3">
                <WikicoinIcon className="h-4 w-4 text-slate-500" aria-hidden />
                <input
                  id="listing-bid"
                  type="number"
                  min={1}
                  step={1}
                  value={startingBid}
                  onChange={(event) => setStartingBid(event.target.value)}
                  className="w-28 bg-transparent py-2.5 text-center text-lg font-semibold tabular-nums text-white focus:outline-none"
                />
              </div>
              <button
                type="button"
                aria-label="Increase starting price"
                onClick={() =>
                  setStartingBid((value) => String((Number.parseInt(value, 10) || 0) + 1))
                }
                className="border-l border-surface-border text-lg text-slate-400 hover:bg-white/5"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <p className="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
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
                      : 'border-surface-border text-slate-400 hover:border-slate-500 hover:text-white',
                  )}
                >
                  {hours >= 24 ? `${hours / 24} day${hours > 24 ? 's' : ''}` : `${hours}h`}
                </button>
              ))}
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowBuyout((value) => !value)}
              className="text-xs text-slate-400 underline decoration-slate-600 underline-offset-4 hover:text-slate-200"
            >
              {showBuyout ? 'Hide instant-buy price' : 'Add an optional instant-buy price'}
            </button>
            {showBuyout ? (
              <div className="mt-2">
                <label
                  htmlFor="listing-buyout"
                  className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
                >
                  Instant-buy price
                </label>
                <input
                  id="listing-buyout"
                  type="number"
                  min={1}
                  step={1}
                  value={buyout}
                  placeholder="Leave empty for auction only"
                  onChange={(event) => setBuyout(event.target.value)}
                  className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 font-mono tabular-nums text-slate-100 placeholder:font-sans placeholder:text-xs placeholder:text-slate-600 focus:border-emerald-400 focus:outline-none focus:ring-1 focus:ring-emerald-400"
                />
                <p className="mt-1 text-xs text-slate-500">
                  You receive 95% of the final price; the remaining 5% is the market fee.
                </p>
              </div>
            ) : null}
          </div>

          {feedback ? (
            <p
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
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
