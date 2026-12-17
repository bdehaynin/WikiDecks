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
 * Market data is free for every player: the trailing 30-day sales overview
 * by rarity on the market tab, and each card's price history on the auction
 * page and in the card inspector.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  ArrowLeft,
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
  errorMessage,
  getCollection,
  getMarketHistory,
  getMarketStats,
  getMyBids,
  listAuctions,
  placeAuctionBid,
  settleAuctions,
  toDisplayCardFromAuctionCard,
  type AuctionListing,
  type MyBid,
  type MyBidsResult,
  type PriceHistory,
  type MarketStats,
} from '@/lib/api-client';
import { minNextBid } from '@/lib/auctions';
import { TIER_LIMITS } from '@/lib/pro';
import { RARITY_LABELS, RARITY_SLUGS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { RarityFilters } from './rarity-filters';
import type { DisplayCard } from '@/lib/card-types';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { PLAYER_AUCTION_SALE_EVENT, usePlayer } from './player-provider';
import {
  CardGridSizeControl,
  cardContentSize,
  cardGridClassName,
  useCardGridSize,
  type CardGridSize,
} from './card-grid-size';
import { AuctionBidHistory } from './cards/card-details-modal';
import { WikiCard } from './wiki-card';
import { CardDetailsModal } from './cards/card-details-modal';
import { useToast } from './toast-provider';
import { WikicoinIcon } from './wikicoin-icon';
import { RarityLabel } from './rarity-badge';
import { RARITY_COLORS } from '@/lib/rarity-styles';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { AuctionListingModal } from './auction-listing-modal';
import { OwnedCardPicker } from './owned-card-picker';
import type { CollectionCard } from '@/lib/api-client';
import { EmptyState } from './empty-state';
import { MarketInsights } from '@/components/cards/market-insights';

/** Re-render countdowns this often; bidding itself always re-fetches. */
const COUNTDOWN_TICK_MS = 20_000;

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

export function MarketplaceView({ initialSearch = '' }: { initialSearch?: string } = {}) {
  const { data: session, status } = useSession();
  const { coins, setCoins, isPro } = usePlayer();
  const setCoinsRef = useRef(setCoins);
  setCoinsRef.current = setCoins;

  const [gridSize, setGridSize] = useCardGridSize();
  const [auctions, setAuctions] = useState<AuctionListing[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const [rarity, setRarity] = useState<RarityTier | null>(null);
  const [sort, setSort] = useState<'ending' | 'recent' | 'lowest' | 'highest'>('ending');
  const [search, setSearch] = useState(initialSearch);
  const debouncedSearch = useDebouncedValue(search);

  const [bidTarget, setBidTarget] = useState<AuctionListing | null>(null);
  const [details, setDetails] = useState<AuctionListing | null>(null);
  const [createCard, setCreateCard] = useState<CollectionCard | null>(null);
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
  const [marketStats, setMarketStats] = useState<MarketStats | null>(null);
  const [marketStatsError, setMarketStatsError] = useState<string | null>(null);
  const [marketStatsLoading, setMarketStatsLoading] = useState(false);
  const [marketStatsRetry, setMarketStatsRetry] = useState(0);

  const isSignedIn = Boolean(session?.user);

  // Filters can change faster than the board loads: only the newest request
  // may write the board. Settling runs at most every 30 seconds, so a filter
  // change does not wait on it each time.
  const boardRequestRef = useRef(0);
  const lastSettleRef = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++boardRequestRef.current;
    setError(null);
    try {
      // Settle first so expired listings clear before the board renders.
      // A failure here is non-fatal: the listing query still works.
      if (Date.now() - lastSettleRef.current > 30_000) {
        lastSettleRef.current = Date.now();
        try {
          const settled = await settleAuctions();
          if (settled.count > 0 && isSignedIn) {
            const balance = await getCollection({ limit: 1 });
            setCoinsRef.current(balance.coins);
          }
        } catch {
          /* offline or anonymous - the board below matters more */
        }
      }
      const board = await listAuctions({ rarity, sort, q: debouncedSearch, limit: 60 });
      if (request !== boardRequestRef.current) return;
      setAuctions(board.auctions);
    } catch (cause) {
      if (request !== boardRequestRef.current) return;
      setError(errorMessage(cause, 'Could not load the auction house.'));
    } finally {
      if (request === boardRequestRef.current) setIsLoading(false);
    }
  }, [rarity, sort, debouncedSearch, isSignedIn]);

  useEffect(() => {
    setIsLoading(true);
    void refresh();
  }, [refresh]);

  // Countdowns under an hour show seconds, so they must tick every second;
  // longer ones only show minutes and can refresh on the slow tick.
  const hasSecondsCountdown = useRef(false);
  hasSecondsCountdown.current = [...auctions, ...myListings, ...(bids?.active ?? [])].some(
    (item) => {
      const left = new Date(item.expiresAt).getTime() - now;
      return left > 0 && left < 60 * 60_000;
    },
  );

  useEffect(() => {
    let last = Date.now();
    const timer = setInterval(() => {
      const current = Date.now();
      if (hasSecondsCountdown.current || current - last >= COUNTDOWN_TICK_MS) {
        last = current;
        setNow(current);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (tab !== 'market' || marketStats) return;
    let cancelled = false;
    setMarketStatsLoading(true);
    setMarketStatsError(null);
    void getMarketStats(true)
      .then((result) => {
        if (!cancelled) setMarketStats(result);
      })
      .catch((cause) => {
        if (!cancelled) setMarketStatsError(errorMessage(cause, 'Could not load market stats.'));
      })
      .finally(() => {
        if (!cancelled) setMarketStatsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, marketStats, marketStatsRetry]);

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
      void refresh();
      void refreshPastSales();
      void refreshListings();
    };
    window.addEventListener(PLAYER_AUCTION_SALE_EVENT, refreshSalesOnNotification);
    return () => window.removeEventListener(PLAYER_AUCTION_SALE_EVENT, refreshSalesOnNotification);
  }, [refresh, refreshPastSales, refreshListings]);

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

  // The tab labels show counts ("My listings (2/5)", "My bids (3)"), so load
  // both summaries as soon as the player is signed in, not only when a tab is
  // opened: otherwise every label reads 0 until it is clicked.
  useEffect(() => {
    if (!isSignedIn) return;
    let cancelled = false;
    void listAuctions({ mine: true, sort: 'ending', limit: 60 })
      .then((board) => {
        if (!cancelled) setMyListings(board.auctions);
      })
      .catch(() => {
        // The listings tab loads (and reports errors) on its own when opened.
      });
    void getMyBids()
      .then((result) => {
        if (!cancelled) setBids((current) => current ?? result);
      })
      .catch(() => {
        // The bids tabs load (and report errors) on their own when opened.
      });
    return () => {
      cancelled = true;
    };
  }, [isSignedIn]);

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
        // Drop it at once so the cancelled lot doesn't linger until the reload.
        setMyListings((current) => current.filter((listing) => listing.id !== auctionId));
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
          <h2 className="text-lg font-semibold text-ink">Sign in to enter the auction house</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">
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
    <div className="max-h-[calc(100dvh-12rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] space-y-6 overflow-y-auto overscroll-y-contain px-0.5 [-webkit-overflow-scrolling:touch] [touch-action:pan-y_pinch-zoom] sm:max-h-none sm:overflow-visible sm:overscroll-auto sm:px-0">
      {bidTarget ? (
        <AuctionPage
          key={bidTarget.id}
          auction={bidTarget}
          balance={coins}
          onBack={() => setBidTarget(null)}
          onBid={(next) => {
            setBidTarget(next);
            void refresh();
            void refreshBids();
          }}
          onBalance={setCoins}
          onCancel={() => {
            void cancelListing(bidTarget.id);
            setBidTarget(null);
          }}
          onUpdate={setBidTarget}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardGridSizeControl size={gridSize} onChange={setGridSize} />
            <button
              type="button"
              onClick={() => {
                setCreateCard(null);
                setShowCreate(true);
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-400 px-5 text-sm font-bold text-emerald-950 shadow-[0_8px_24px_-12px_rgba(52,211,153,0.75)] transition hover:-translate-y-0.5 hover:from-emerald-300 hover:to-teal-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200 focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            >
              <Plus className="h-4 w-4" aria-hidden />
              Sell a card
            </button>
          </div>
          <div
            className="scrollbar-none flex gap-1 overflow-x-auto rounded-xl bg-surface-sunken p-1 ring-1 ring-surface-border"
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
              <MarketAnalytics
                stats={marketStats}
                loading={marketStatsLoading}
                error={marketStatsError}
                onRetry={() => setMarketStatsRetry((value) => value + 1)}
              />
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
                      className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-ink-body placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <select
                    value={sort}
                    onChange={(event) =>
                      setSort(event.target.value as 'ending' | 'recent' | 'lowest' | 'highest')
                    }
                    className="rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    aria-label="Sort auctions"
                  >
                    <option value="ending">Ending soon</option>
                    <option value="recent">Recently listed</option>
                    <option value="lowest">Lowest bid</option>
                    <option value="highest">Highest bid</option>
                  </select>
                </div>
                <div className="w-full min-w-0">
                  <RarityFilters
                    selected={new Set(rarity ? [rarity] : [])}
                    onToggle={(tier) => setRarity(rarity === tier ? null : tier)}
                    onClear={() => setRarity(null)}
                    label="Filter by rarity"
                  />
                </div>
              </div>

              {error ? (
                <p
                  role="alert"
                  className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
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
                <ul className={cardGridClassName(gridSize)}>
                  {auctions.map((auction) => (
                    <li key={auction.id} className="flex flex-col gap-2">
                      <WikiCard
                        size={cardContentSize(gridSize)}
                        gridDensity={gridSize}
                        card={toDisplayCardFromAuctionCard(auction.card)}
                        onSelect={() => setBidTarget(auction)}
                      />
                      <AuctionMeta auction={auction} now={now} />
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  icon={<Gavel className="h-9 w-9 text-slate-600" aria-hidden />}
                  title="No auctions right now"
                  description="There are no active auctions. List a card to start one."
                />
              )}
            </>
          ) : null}

          {tab === 'listings' ? (
            <MyListingsPanel
              gridSize={gridSize}
              listings={myListings}
              pastSales={pastSales ?? []}
              view={listingView}
              onViewChange={setListingView}
              salesLoading={salesLoading}
              isLoading={listingsLoading}
              now={now}
              onRefresh={() => void refreshListings()}
              onRefreshSales={() => void refreshPastSales()}
              onOpenAuction={setBidTarget}
              onOpenDetails={setDetails}
            />
          ) : null}

          {tab === 'bids' ? (
            <LiveBidsSection
              gridSize={gridSize}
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
              gridSize={gridSize}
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
              gridSize={gridSize}
              bids={bids?.history ?? null}
              isLoading={bidsLoading}
              hasMore={Boolean(bids?.historyCursor)}
              isLoadingMore={historyLoadingMore}
              onLoadMore={() => void loadMoreHistory()}
              onOpenDetails={(bid) => setDetails(myBidToListing(bid))}
            />
          ) : null}
        </>
      )}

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

      {showCreate && !createCard ? (
        <OwnedCardPicker
          forSale
          excludedIds={listedCopyIds}
          onClose={() => setShowCreate(false)}
          onSelect={(card) => setCreateCard(card)}
        />
      ) : null}
      {showCreate && createCard ? (
        <AuctionListingModal
          onChooseAnother={() => setCreateCard(null)}
          initialCard={createCard}
          listedCopyIds={listedCopyIds}
          activeCount={myListings.length}
          maxActive={isPro ? TIER_LIMITS.PRO.maxActiveAuctions : TIER_LIMITS.FREE.maxActiveAuctions}
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false);
            setIsLoading(true);
            void refresh();
            void refreshListings();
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
        active ? 'bg-surface-raised text-ink shadow' : 'text-ink-muted hover:text-ink-body',
      )}
    >
      {label}
    </button>
  );
}

function AuctionMeta({ auction, now }: { auction: AuctionListing; now: number }) {
  const hasBids = auction.currentBid > 0;
  return (
    <div className="space-y-1.5 px-1 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <p className="whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            {hasBids ? 'Current bid' : 'Starting at'}
          </p>
          <p className="mt-0.5 inline-flex items-center gap-1 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
            <WikicoinIcon className="h-4 w-4" />
            {formatNumber(hasBids ? auction.currentBid : auction.startingBid)}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="inline-flex items-center gap-1 whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            <Timer className="h-3 w-3" aria-hidden />
            Time left
          </p>
          <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink-body">
            {timeLeft(auction.expiresAt, now)}
          </p>
        </div>
      </div>
      {auction.isHighestBidder ? (
        <p className="font-medium text-emerald-700 dark:text-emerald-300">
          You hold the highest bid
        </p>
      ) : auction.isSeller ? (
        <p className="truncate text-slate-500">
          Your listing · {auction.bidsCount} bid{auction.bidsCount === 1 ? '' : 's'}
        </p>
      ) : (
        <p className="truncate text-slate-500">
          Sold by <span className="text-ink-secondary">{auction.seller.username}</span>
        </p>
      )}
    </div>
  );
}

/** Footer for auctions that already ended: what it sold for (or did not), and who by. */
function EndedMeta({
  sold,
  soldLabel = 'Sold for',
  amount,
  byLine,
}: {
  sold: boolean;
  soldLabel?: string;
  amount: number;
  byLine?: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5 px-1 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <p className="whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            {sold ? soldLabel : 'Not sold'}
          </p>
          <p
            className={cn(
              'mt-0.5 inline-flex items-center gap-1 font-mono text-sm font-semibold tabular-nums',
              sold ? 'text-emerald-700 dark:text-emerald-300' : 'text-ink-muted',
            )}
          >
            <WikicoinIcon className="h-4 w-4" />
            {formatNumber(amount)}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="inline-flex items-center gap-1 whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            <Timer className="h-3 w-3" aria-hidden />
            Duration
          </p>
          <p className="mt-0.5 text-sm font-semibold text-ink-secondary">Ended</p>
        </div>
      </div>
      {byLine ? <p className="truncate text-slate-500">{byLine}</p> : null}
    </div>
  );
}

function isSoldBid(bid: MyBid): boolean {
  return (bid.status === 'SOLD' || bid.status === 'COMPLETED') && bid.currentBid > 0;
}

// ---------------------------------------------------------------------------
// My active listings and completed sales
// ---------------------------------------------------------------------------

function MyListingsPanel({
  gridSize,
  listings,
  pastSales,
  view,
  onViewChange,
  salesLoading,
  isLoading,
  now,
  onRefresh,
  onRefreshSales,
  onOpenAuction,
  onOpenDetails,
}: {
  gridSize: CardGridSize;
  listings: AuctionListing[];
  pastSales: AuctionListing[];
  view: 'active' | 'sales';
  onViewChange: (view: 'active' | 'sales') => void;
  salesLoading: boolean;
  isLoading: boolean;
  now: number;
  onRefresh: () => void;
  onRefreshSales: () => void;
  onOpenAuction: (auction: AuctionListing) => void;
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
          <h2 className="text-sm font-semibold text-ink">
            {showingSales ? 'Past sales' : 'Active listings'}
          </h2>
          <p className="text-xs text-slate-500">
            {showingSales
              ? 'Completed sales and the WikiCoins credited to your balance.'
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
        <ul className={cardGridClassName(gridSize)}>
          {pastSales.map((auction) => (
            <li key={auction.id} className="flex flex-col gap-2">
              <WikiCard
                size={cardContentSize(gridSize)}
                gridDensity={gridSize}
                card={toDisplayCardFromAuctionCard(auction.card)}
                onSelect={() => onOpenDetails(auction)}
              />
              <EndedMeta
                sold
                amount={auction.currentBid}
                byLine={
                  auction.highestBidder ? (
                    <>
                      Sold to{' '}
                      <span className="text-ink-secondary">{auction.highestBidder.username}</span>
                    </>
                  ) : null
                }
              />
            </li>
          ))}
        </ul>
      ) : !showingSales && listings.length > 0 ? (
        <ul className={cardGridClassName(gridSize)}>
          {listings.map((auction) => (
            <li key={auction.id} className="flex flex-col gap-2">
              <WikiCard
                size={cardContentSize(gridSize)}
                gridDensity={gridSize}
                card={toDisplayCardFromAuctionCard(auction.card)}
                onSelect={() => onOpenAuction(auction)}
              />
              <AuctionMeta auction={auction} now={now} />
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
          description="Your active listings appear here."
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
  gridSize,
  bids,
  isLoading,
  hasMore,
  isLoadingMore,
  onLoadMore,
  now,
  onOpenBid,
}: {
  gridSize: CardGridSize;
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
        title="No active bids"
        description="Place a bid on the Market tab to see it here."
      />
    );
  }
  return (
    <div className="space-y-5">
      {bids && bids.length > 0 ? (
        <ul className={cardGridClassName(gridSize)}>
          {bids.map((bid) => (
            <li key={bid.auctionId} className="flex flex-col gap-2">
              <WikiCard
                card={myBidFace(bid)}
                size={cardContentSize(gridSize)}
                gridDensity={gridSize}
                onSelect={() => onOpenBid(bid)}
              />
              <div className="space-y-1.5 px-1 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <div className="min-w-0">
                    <p className="whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Current bid
                    </p>
                    <p className="mt-0.5 inline-flex items-center gap-1 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                      <WikicoinIcon className="h-4 w-4" />
                      {formatNumber(bid.currentBid)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="inline-flex items-center gap-1 whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      <Timer className="h-3 w-3" aria-hidden />
                      Time left
                    </p>
                    <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink-body">
                      {timeLeft(bid.expiresAt, now)}
                    </p>
                  </div>
                </div>
                <p className="flex items-center justify-between gap-2 text-slate-500">
                  <span className="truncate">
                    Your bid{' '}
                    <span className="text-ink-secondary">{formatNumber(bid.myBid ?? 0)}</span>
                  </span>
                  <span
                    className={cn(
                      'shrink-0 font-semibold',
                      bid.winning
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-red-600 dark:text-red-300',
                    )}
                  >
                    {bid.winning ? 'Winning' : 'Outbid'}
                  </span>
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-center text-sm text-ink-muted">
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
  gridSize,
  bids,
  isLoading,
  hasMore,
  isLoadingMore,
  onLoadMore,
  onOpenDetails,
}: {
  gridSize: CardGridSize;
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
        description="Cards from auctions you win appear here."
      />
    );
  }
  return (
    <div className="space-y-5">
      {bids && bids.length > 0 ? (
        <ul className={cardGridClassName(gridSize)}>
          {bids.map((bid) => (
            <li key={bid.auctionId} className="flex flex-col gap-2">
              <WikiCard
                card={myBidFace(bid)}
                size={cardContentSize(gridSize)}
                gridDensity={gridSize}
                onSelect={() => onOpenDetails(bid)}
              />
              <EndedMeta
                sold
                soldLabel="Won for"
                amount={bid.currentBid}
                byLine={
                  <>
                    Sold by <span className="text-ink-secondary">{bid.seller.username}</span>
                  </>
                }
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-center text-sm text-ink-muted">
          No wins on this page. Load older results to continue.
        </p>
      )}
      {hasMore ? <LoadOlderAuctions loading={isLoadingMore} onClick={onLoadMore} /> : null}
    </div>
  );
}

function BidHistorySection({
  gridSize,
  bids,
  isLoading,
  hasMore,
  isLoadingMore,
  onLoadMore,
  onOpenDetails,
}: {
  gridSize: CardGridSize;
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
        description="Your completed auctions, results, and refunds appear here."
      />
    );
  }
  return (
    <div className="space-y-5">
      {bids && bids.length > 0 ? (
        <ul className={cardGridClassName(gridSize)}>
          {bids.map((bid) => (
            <li key={bid.auctionId} className="flex flex-col gap-2">
              <WikiCard
                card={myBidFace(bid)}
                size={cardContentSize(gridSize)}
                gridDensity={gridSize}
                onSelect={() => onOpenDetails(bid)}
              />
              <EndedMeta
                sold={isSoldBid(bid)}
                soldLabel={bid.winning ? 'Won for' : 'Sold for'}
                amount={isSoldBid(bid) ? bid.currentBid : bid.startingBid}
                byLine={
                  <>
                    Sold by <span className="text-ink-secondary">{bid.seller.username}</span>
                  </>
                }
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-center text-sm text-ink-muted">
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
// Auction page: the card, the bid form and the bid history
// ---------------------------------------------------------------------------

function AuctionPage({
  auction,
  balance,
  onBack,
  onBid,
  onBalance,
  onCancel,
  onUpdate,
}: {
  auction: AuctionListing;
  balance: number | null;
  onBack: () => void;
  onBid: (next: AuctionListing) => void;
  onBalance: (coins: number) => void;
  onCancel: () => void;
  /** A fresher copy of this lot, read while the page is open. */
  onUpdate: (next: AuctionListing) => void;
}) {
  // Same +5% raise rule as the server: the floor beats both +1 coin (so
  // penny auctions stay biddable) and +5% (so whales cannot snipe by a coin).
  const minimum = minNextBid({ startingBid: auction.startingBid, currentBid: auction.currentBid });
  const [amount, setAmount] = useState(String(minimum));
  const [maxBid, setMaxBid] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isBuyingOut, setIsBuyingOut] = useState(false);
  // Set once this player bought the lot outright: the lot is closed and the
  // card is theirs, so the bid form must not stay on screen.
  const [boughtFor, setBoughtFor] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'success'; text: string } | null>(
    null,
  );
  const [historyState, setHistoryState] = useState<{
    cardId: string;
    status: 'loading' | 'loaded' | 'error';
    history?: PriceHistory;
    error?: string;
  } | null>(null);
  const historyStateRef = useRef(historyState);
  historyStateRef.current = historyState;
  const [historyRetry, setHistoryRetry] = useState(0);
  const { notify } = useToast();

  // Keep the floor in step if a rival bids while the modal is open.
  useEffect(() => {
    setAmount((current) => {
      const parsed = Number.parseInt(current, 10);
      return Number.isFinite(parsed) && parsed >= minimum ? current : String(minimum);
    });
  }, [minimum]);

  useEffect(() => {
    const latestHistory = historyStateRef.current;
    const current = latestHistory?.cardId === auction.card.id ? latestHistory : null;
    if (current?.status === 'loaded' || current?.status === 'error') return;
    let cancelled = false;
    setHistoryState({ cardId: auction.card.id, status: 'loading' });
    void getMarketHistory(auction.card.id)
      .then((result) => {
        if (!cancelled) {
          setHistoryState({ cardId: auction.card.id, status: 'loaded', history: result });
        }
      })
      .catch((cause) => {
        if (!cancelled) {
          setHistoryState({
            cardId: auction.card.id,
            status: 'error',
            error: errorMessage(cause, 'Could not load price history.'),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [auction.card.id, historyRetry]);

  async function buyout() {
    if (auction.buyoutPrice === null) return;
    setIsBuyingOut(true);
    setFeedback(null);
    try {
      const result = await buyoutAuction(auction.id);
      onBalance(result.coinsRemaining);
      const board = await listAuctions({ id: auction.id }).catch(() => ({ auctions: [] }));
      // Fall back to a local snapshot if the lot can't be read back, so the
      // parent still refreshes (same pattern as the bid flow below).
      const next = board.auctions.find((entry) => entry.id === auction.id) ?? {
        ...auction,
        currentBid: result.price,
        highestBidderId: 'you',
        bidsCount: auction.bidsCount + 1,
        isHighestBidder: true,
      };
      onBid(next);
      setBoughtFor(result.price);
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
          ? 'You do not have enough WikiCoins for the instant-buy price.'
          : cause instanceof ApiError && cause.status === 410
            ? 'That auction just ended. Your WikiCoins were not moved.'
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
        text: 'Your maximum bid must be a whole number at least as high as your bid.',
      });
      return;
    }
    setIsSubmitting(true);
    setFeedback(null);
    try {
      const result = await placeAuctionBid(auction.id, bid, max);
      onBalance(result.coinsRemaining);
      const board = await listAuctions({ id: auction.id }).catch(() => ({ auctions: [] }));
      // If the lot can't be read back, build it from the bid's own answer.
      // A defended bid leaves the rival in the lead.
      const next = board.auctions.find((entry) => entry.id === auction.id) ?? {
        ...auction,
        currentBid: result.leadingBid,
        expiresAt: result.expiresAt,
        highestBidderId: result.proxyDefended ? auction.highestBidderId : 'you',
        bidsCount: auction.bidsCount + (result.proxyDefended ? 2 : 1),
        isHighestBidder: !result.proxyDefended,
      };
      onBid(next);
      if (result.proxyDefended) {
        const text =
          'Another player’s automatic bid is higher, so they keep the lead. None of your WikiCoins were taken.';
        setFeedback({ kind: 'error', text });
        notify(text);
      } else {
        setFeedback({
          kind: 'success',
          text: `Bid of ${formatWikicoins(result.amount)} placed - you are the highest bidder. WikiCoins are held in escrow until someone outbids you.${result.extended ? ' The auction was extended by one minute.' : ''}`,
        });
        notify(`Bid of ${formatWikicoins(result.amount)} placed.`, 'success');
      }
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.status === 402
          ? 'Not enough WikiCoins for that bid. Lower the amount or buy more WikiCoins.'
          : cause instanceof ApiError && cause.status === 410
            ? 'That auction just ended. Your WikiCoins were not moved.'
            : errorMessage(cause, 'Could not place the bid.');
      setFeedback({ kind: 'error', text: message });
      notify(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  const hasBids = auction.currentBid > 0;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const isEnded = auction.status !== 'ACTIVE' || new Date(auction.expiresAt).getTime() <= now;
  const isClosed = boughtFor !== null || isEnded;

  // Re-read the lot while it is open: a rival's bid, an anti-snipe extension
  // or the close then shows here without leaving the page.
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  useEffect(() => {
    if (boughtFor !== null || auction.status !== 'ACTIVE') return;
    let cancelled = false;
    const poll = async () => {
      try {
        const { auctions } = await listAuctions({ id: auction.id });
        const fresh = auctions.find((entry) => entry.id === auction.id);
        if (!cancelled && fresh) onUpdateRef.current(fresh);
      } catch {
        /* offline for a moment: the next tick tries again */
      }
    };
    const timer = window.setInterval(() => void poll(), 15_000);
    // Right at the advertised close, look again: an extension may have moved it.
    const untilClose = new Date(auction.expiresAt).getTime() - Date.now();
    const closeTimer =
      untilClose > 0 && untilClose < 15 * 60_000
        ? window.setTimeout(() => void poll(), untilClose + 1_500)
        : undefined;
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      if (closeTimer !== undefined) window.clearTimeout(closeTimer);
    };
  }, [auction.id, auction.status, auction.expiresAt, boughtFor]);
  const parsedAmount = Number.parseInt(amount, 10);
  const step = (delta: number) =>
    setAmount(
      String(Math.max(minimum, (Number.isFinite(parsedAmount) ? parsedAmount : minimum) + delta)),
    );

  return (
    <div className="touch-pan-y space-y-6 [overscroll-behavior-y:contain]">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-sm text-ink-muted transition hover:text-ink-body"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Back to the market
      </button>

      <div className="grid gap-6 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] md:items-start">
        <div className="mx-auto w-full max-w-[20rem]">
          <WikiCard
            card={toDisplayCardFromAuctionCard(auction.card)}
            size="lg"
            action={null}
            interactive={false}
          />
        </div>

        <div className="min-w-0 space-y-4">
          <div>
            <h1 className="text-2xl font-bold text-ink">{auction.card.displayTitle}</h1>
            <p className="mt-1 text-sm text-ink-muted">
              {auction.isSeller ? (
                'Your listing'
              ) : (
                <>
                  Listed by{' '}
                  <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                    {auction.seller.username}
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="panel space-y-3 p-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                {hasBids ? 'Current bid' : 'Starting bid'}
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                <WikicoinIcon className="h-6 w-6" />
                {formatNumber(hasBids ? auction.currentBid : auction.startingBid)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="inline-flex items-center gap-2 text-ink-muted">
                <Timer className="h-4 w-4" aria-hidden />
                Time left
              </span>
              <span className="font-mono font-semibold tabular-nums text-ink-body">
                {boughtFor !== null ? 'Sold' : timeLeft(auction.expiresAt, now)}
              </span>
            </div>
            {auction.isHighestBidder && !isClosed ? (
              <p className="rounded-lg bg-emerald-500/10 px-3 py-1.5 text-center text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-500/30 dark:text-emerald-300">
                You hold the highest bid
              </p>
            ) : null}
          </div>

          {auction.isSeller ? (
            <div className="panel space-y-3 p-4">
              {!hasBids ? (
                <button type="button" onClick={onCancel} className="btn-ghost w-full">
                  <X className="h-4 w-4" aria-hidden />
                  Cancel listing
                </button>
              ) : (
                <p className="text-center text-xs text-slate-500">
                  Your listing has bids. Payment is credited automatically after it ends.
                </p>
              )}
            </div>
          ) : isClosed ? (
            <div className="panel space-y-3 p-4 text-center">
              {boughtFor !== null ? (
                <>
                  <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                    You bought this card for {formatWikicoins(boughtFor)}.
                  </p>
                  <p className="text-xs text-ink-muted">It is already in your collection.</p>
                  <div className="flex flex-wrap justify-center gap-2 pt-1">
                    <Link href="/collection" className="btn-primary px-5">
                      Open my collection
                    </Link>
                    <button type="button" onClick={onBack} className="btn-ghost px-5">
                      Back to the market
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold text-ink-body">This auction has ended.</p>
                  <p className="text-xs text-ink-muted">
                    {auction.isHighestBidder
                      ? 'You hold the winning bid. The card arrives in your collection as soon as the sale is settled.'
                      : 'Bidding is closed. Any WikiCoins you had held for this lot are refunded automatically.'}
                  </p>
                  <button type="button" onClick={onBack} className="btn-ghost mx-auto px-5">
                    Back to the market
                  </button>
                </>
              )}
            </div>
          ) : (
            <form onSubmit={submit} className="panel space-y-3 p-4">
              <div className="flex items-center justify-between gap-3 text-sm text-ink-muted">
                <span>
                  Your balance:{' '}
                  <span className="font-semibold text-ink-body">
                    {balance === null ? '-' : formatNumber(balance)}
                  </span>{' '}
                  WikiCoins
                </span>
                <span>Minimum bid: {formatNumber(minimum)}</span>
              </div>

              <div className="flex flex-wrap items-stretch gap-2">
                <div className="grid min-w-[12rem] flex-1 grid-cols-[44px_1fr_44px] overflow-hidden rounded-xl border border-surface-border bg-surface-sunken">
                  <button
                    type="button"
                    aria-label="Lower your bid"
                    onClick={() => step(-1)}
                    className="text-xl text-ink-muted transition hover:bg-white/5 hover:text-ink"
                  >
                    −
                  </button>
                  <input
                    id="bid-amount"
                    aria-label="Your bid"
                    type="number"
                    min={minimum}
                    step={1}
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    className="min-w-0 bg-transparent py-3 text-center font-mono text-lg tabular-nums text-ink-body focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label="Raise your bid"
                    onClick={() => step(1)}
                    className="text-xl text-ink-muted transition hover:bg-white/5 hover:text-ink"
                  >
                    +
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="btn-primary min-w-[8rem] px-6"
                >
                  {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  {isSubmitting ? 'Placing bid…' : 'Place bid'}
                </button>
              </div>

              <div>
                <label
                  htmlFor="bid-max"
                  className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-ink-muted"
                >
                  Maximum bid (optional)
                </label>
                <input
                  id="bid-max"
                  type="number"
                  min={minimum}
                  step={1}
                  value={maxBid}
                  onChange={(event) => setMaxBid(event.target.value)}
                  placeholder={`At least ${formatNumber(minimum)}`}
                  className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 font-mono tabular-nums text-ink-body placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <p className="mt-1 text-xs text-slate-500">
                  Automatically raises your bid, up to this limit, when another player bids.
                </p>
              </div>

              {feedback ? (
                <p
                  role={feedback.kind === 'error' ? 'alert' : 'status'}
                  className={
                    feedback.kind === 'error'
                      ? 'rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-200'
                      : 'rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200'
                  }
                >
                  {feedback.text}
                </p>
              ) : null}

              <p className="text-xs leading-relaxed text-slate-500">
                Your bid is held in escrow and refunded in full if someone outbids you.
              </p>

              {auction.buyoutPrice !== null && auction.currentBid < auction.buyoutPrice ? (
                <div className="space-y-2 border-t border-surface-border pt-3">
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
                    {isBuyingOut
                      ? 'Buying…'
                      : `Buy now for ${formatWikicoins(auction.buyoutPrice)}`}
                  </button>
                  <p className="text-center text-[11px] text-slate-500">
                    Receive this card immediately at the instant-buy price.
                  </p>
                </div>
              ) : null}
            </form>
          )}
        </div>
      </div>

      <AuctionBidHistory auctionId={auction.id} refreshKey={auction.currentBid} />

      <PriceHistoryBlock
        history={historyState?.cardId === auction.card.id ? historyState : null}
        onRetry={() => {
          setHistoryState(null);
          setHistoryRetry((value) => value + 1);
        }}
      />
    </div>
  );
}

function MarketAnalytics({
  stats,
  loading,
  error,
  onRetry,
}: {
  stats: MarketStats | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  if (error && !stats) {
    return (
      <section className="panel flex flex-wrap items-center justify-between gap-3 p-4">
        <p role="alert" className="text-sm text-red-600 dark:text-red-300">
          {error}
        </p>
        <button type="button" onClick={onRetry} className="btn-ghost min-h-9 px-3 text-xs">
          Retry market stats
        </button>
      </section>
    );
  }
  if (!stats && loading) {
    return (
      <section
        className="panel flex min-h-24 items-center justify-center gap-2 p-4 text-sm text-slate-500"
        aria-busy="true"
      >
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        Loading 30-day market stats…
      </section>
    );
  }
  if (!stats?.detail) return null;

  const detail = stats.detail;
  const busiest = RARITY_TIERS.reduce(
    (best, tier) =>
      (detail.byRarity[tier]?.count ?? 0) > (detail.byRarity[best]?.count ?? 0) ? tier : best,
    RARITY_TIERS[0]!,
  );
  const busiestCount = detail.byRarity[busiest]?.count ?? 0;
  return (
    <section aria-labelledby="market-analytics-title" className="panel space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-wider text-ink-muted">
            Auction house
          </p>
          <h2 id="market-analytics-title" className="text-lg font-bold tracking-tight text-ink">
            Market activity · last {detail.windowDays} days
          </h2>
        </div>
        <dl className="flex gap-2">
          <div className="rounded-xl bg-surface-sunken px-3 py-2 ring-1 ring-inset ring-surface-border">
            <dt className="text-[10px] font-medium uppercase tracking-wider text-ink-muted">
              Completed sales
            </dt>
            <dd className="text-sm font-semibold tabular-nums text-ink">
              {formatNumber(detail.salesCount)}
            </dd>
          </div>
          {busiestCount ? (
            <div className="rounded-xl bg-surface-sunken px-3 py-2 ring-1 ring-inset ring-surface-border">
              <dt className="text-[10px] font-medium uppercase tracking-wider text-ink-muted">
                Most traded
              </dt>
              <dd className="text-sm">
                <RarityLabel rarity={busiest} />
              </dd>
            </div>
          ) : null}
        </dl>
      </div>

      <div className="overflow-x-auto rounded-xl ring-1 ring-inset ring-surface-border">
        <table className="w-full min-w-[28rem] text-left text-xs">
          <thead className="bg-surface-sunken text-[10px] uppercase tracking-wider text-ink-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Rarity
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Sales
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Average
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Low–high
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-border">
            {RARITY_TIERS.map((tier) => {
              const bucket = detail.byRarity[tier];
              const sold = Boolean(bucket?.count);
              return (
                <tr key={tier} className={sold ? 'text-ink-body' : 'text-ink-muted opacity-60'}>
                  <th scope="row" className="px-3 py-2.5 font-medium">
                    <span className="inline-flex items-center gap-2">
                      <span
                        aria-hidden
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: RARITY_COLORS[tier].base }}
                      />
                      {RARITY_LABELS[tier]}
                    </span>
                  </th>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatNumber(bucket?.count ?? 0)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {sold ? (
                      <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-ink">
                        <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
                        {formatNumber(bucket!.avgSold)}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-ink-muted">
                    {sold
                      ? `${formatNumber(bucket!.minSold)} – ${formatNumber(bucket!.maxSold)}`
                      : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {detail.recentSales.length ? (
        <div>
          <h3 className="mb-2 text-[10px] font-medium uppercase tracking-wider text-ink-muted">
            Recent sales
          </h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {detail.recentSales.slice(0, 6).map((sale, index) => (
              <li
                key={`${sale.wikiTitle}-${sale.soldAt}-${index}`}
                className="flex min-w-0 items-center justify-between gap-3 rounded-xl bg-surface-sunken px-3 py-2.5 text-xs ring-1 ring-inset ring-surface-border"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{
                      backgroundColor:
                        RARITY_COLORS[sale.rarity as RarityTier]?.base ?? 'var(--muted)',
                    }}
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-ink" title={sale.title}>
                      {sale.title}
                    </span>
                    <span className="text-[10px] text-ink-muted">
                      {RARITY_LABELS[sale.rarity as RarityTier] ?? sale.rarity} ·{' '}
                      {new Date(sale.soldAt).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </span>
                  </span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 font-semibold tabular-nums text-ink">
                  <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
                  {formatNumber(sale.price)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-xs text-ink-muted">No completed sales in this 30-day window yet.</p>
      )}
    </section>
  );
}

function PriceHistoryBlock({
  history,
  onRetry,
}: {
  history: {
    status: 'loading' | 'loaded' | 'error';
    history?: PriceHistory;
    error?: string;
  } | null;
  onRetry: () => void;
}) {
  if (history?.status === 'error') {
    return (
      <div className="rounded-lg bg-surface-sunken px-3 py-3 text-center ring-1 ring-surface-border">
        <p role="alert" className="text-xs text-red-600 dark:text-red-300">
          {history.error}
        </p>
        <button type="button" onClick={onRetry} className="btn-ghost mt-2 min-h-9 px-3 text-xs">
          Retry price history
        </button>
      </div>
    );
  }
  if (!history || history.status === 'loading' || !history.history) {
    return (
      <p className="flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        Loading 30-day sale history…
      </p>
    );
  }
  const data = history.history;
  if (data.points.length === 0) {
    return (
      <p className="text-center text-xs text-slate-500">
        No completed sales for this card in the last 30 days.
      </p>
    );
  }
  return (
    <div className="panel p-4">
      <h3 className="mb-3 text-sm font-semibold text-ink">Market data</h3>
      <MarketInsights history={data} wide />
    </div>
  );
}
