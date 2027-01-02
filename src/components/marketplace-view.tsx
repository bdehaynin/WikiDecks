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

import { keepAnswer, lastAnswer } from '@/lib/last-answer';
import { wikipediaArticleUrl } from '@/lib/card-details';
import { useFirstFew } from '@/lib/first-few';
import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronDown,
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
  answerLost,
  cancelAuction,
  errorMessage,
  getCollection,
  getMarketHistory,
  getMarketStats,
  getLotStanding,
  getMyBids,
  listAuctions,
  placeAuctionBid,
  settleAuctions,
  toDisplayCardFromAuctionCard,
  type AuctionListing,
  type AuctionBidView,
  type LotStanding,
  type MyBid,
  type MyBidsResult,
  type PriceHistory,
  type MarketStats,
} from '@/lib/api-client';
import { serverNow } from '@/lib/server-clock';
import { isSurprisingBid, minNextBid, SELLER_SHARE_PERCENT } from '@/lib/auctions';
import { botCardValue } from '@/lib/bots';
import { TIER_LIMITS } from '@/lib/pro';
import { RARITY_LABELS, RARITY_SLUGS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { moveWithArrows } from '@/components/keyboard-groups';
import { RarityFilters } from './rarity-filters';
import { SECTION_TABS, sectionTab } from './section-tabs';
import { SelectMenu } from './select-menu';
import { ShowToFriend } from './show-to-friend';
import { auctionLotPath } from '@/lib/sale-notice';
import type { DisplayCard } from '@/lib/card-types';
import { formatDayShort, formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { PLAYER_AUCTION_SALE_EVENT, usePlayer } from './player-provider';
import {
  CardGridLoading,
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
import { RARITY_COLORS } from '@/lib/rarity-styles';
import type { AuctionSort } from '@/lib/market';
import { NOTICES_DUE_EVENT } from '@/lib/notifications';
import { useStreamingMode } from '@/lib/settings';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { useLotStream, type LotUpdate } from '@/lib/use-lot-stream';
import { useSearchSort } from '@/lib/use-search-sort';
import { AuctionListingModal } from './auction-listing-modal';
import { OwnedCardPicker } from './owned-card-picker';
import { NeedCoinsLink } from './need-coins-link';
import { EmptyState } from './empty-state';
import { LoadError } from './load-error';
import { MarketplaceOutline } from './marketplace-outline';
import { ConfirmDialog } from './confirm-dialog';
import { useBackToClose } from './use-back-to-close';
import { useKeptPlace } from './use-kept-place';
import { WishFromSearch } from './wish-from-search';
import { MarketInsights } from '@/components/cards/market-insights';

/** Re-render countdowns this often; bidding itself always re-fetches. */
const COUNTDOWN_TICK_MS = 20_000;

const BOARD_PAGE = 60;
/** Bids younger than this are shown as they are; older ones are read again. */
const BIDS_FRESH_MS = 10_000;
/** A page is not left open longer than this in the hope of seeing a lot close. */
const LONGEST_CLOSE_WAIT_MS = 24 * 60 * 60_000;

/** Pages are read by offset, so a lot that moved between two reads can repeat. */
function uniqueLots(lots: AuctionListing[]): AuctionListing[] {
  return [...new Map(lots.map((lot) => [lot.id, lot])).values()];
}

/**
 * The first page read again, in front of the older pages already on screen, so
 * coming back to a long list neither shortens it nor loses the player's place.
 */
export function mergeFreshBids(current: MyBidsResult | null, fresh: MyBidsResult): MyBidsResult {
  if (!current) return fresh;
  const seen = new Set([...fresh.active, ...fresh.history].map((bid) => bid.auctionId));
  const older = (rows: MyBid[]) => rows.filter((bid) => !seen.has(bid.auctionId));
  const moreActive = fresh.activeCursor !== null && current.active.length > fresh.active.length;
  const moreHistory = fresh.historyCursor !== null && current.history.length > fresh.history.length;
  return {
    ...fresh,
    ...(moreActive
      ? {
          active: [...fresh.active, ...older(current.active)],
          activeCursor: current.activeCursor,
        }
      : {}),
    ...(moreHistory
      ? {
          history: [...fresh.history, ...older(current.history)],
          historyCursor: current.historyCursor,
        }
      : {}),
  };
}

function timeLeft(expiresAt: string, now: number): string {
  const ms = new Date(expiresAt).getTime() - now;
  if (Number.isNaN(ms) || ms <= 0) return 'Ended';
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) {
    const seconds = Math.floor((ms % 60_000) / 1000);
    if (minutes === 0) return `${seconds}s`;
    return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  return hours % 24 > 0
    ? `${Math.floor(hours / 24)}d ${hours % 24}h`
    : `${Math.floor(hours / 24)}d`;
}

/** The lot closes within a minute: its clock stands out. */
function lastMinute(expiresAt: string, now: number): boolean {
  const ms = new Date(expiresAt).getTime() - now;
  return ms > 0 && ms < 60_000;
}

/**
 * The seller's copy, for the card's window: locked in the lot, so it never carries the star. Once
 * the lot is over the copy is sold or free again, and the window must not call it "up for auction".
 */
export function listedCopy(lot: Pick<AuctionListing, 'isSeller' | 'status' | 'userCardId'>) {
  if (!lot.isSeller || lot.status !== 'ACTIVE') return null;
  return { userCardId: lot.userCardId, inAuction: true, isFavorite: false };
}

/** What the bid form gives way to at the close: who got the card, and what is next. */
function LotEnded({
  auction,
  onBack,
  onListAgain,
}: {
  auction: AuctionListing;
  onBack: () => void;
  onListAgain: (auction: AuctionListing) => void;
}) {
  const settled = auction.status !== 'ACTIVE';
  const sold = auction.currentBid > 0 && !['CANCELLED', 'EXPIRED'].includes(auction.status);
  const won = sold && Boolean(auction.isHighestBidder);
  const title = won
    ? `You won ${auction.card.displayTitle}!`
    : auction.isSeller && sold
      ? 'Sold!'
      : 'This auction has ended';
  const detail = won
    ? settled
      ? 'The card is in your collection.'
      : 'The card is on its way to your collection.'
    : auction.isSeller
      ? sold
        ? settled
          ? auction.saleFee
            ? `${formatWikicoins(auction.currentBid - auction.saleFee)} are in your balance, after the ${100 - SELLER_SHARE_PERCENT}% fee.`
            : 'The WikiCoins are in your balance.'
          : 'The WikiCoins are on their way.'
        : settled
          ? 'Nobody bid. The card is still yours.'
          : 'Checking the result…'
      : sold && auction.highestBidder
        ? `${auction.highestBidder.username} won the card.`
        : 'Bidding is closed.';
  const celebrate = won || (auction.isSeller && sold);
  return (
    <div
      role="status"
      className={cn(
        'panel flex flex-col items-center gap-2 p-5 text-center',
        celebrate && 'border-amber-400/60 bg-amber-400/10',
      )}
    >
      {celebrate ? (
        <Trophy
          className="h-12 w-12 text-amber-600 motion-safe:animate-trophy-land dark:text-amber-300"
          aria-hidden
        />
      ) : null}
      <p
        className={cn(
          'font-display font-bold text-ink [overflow-wrap:anywhere]',
          celebrate ? 'text-2xl' : 'text-lg',
        )}
      >
        {title}
      </p>
      <p className="text-sm text-ink-secondary">{detail}</p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        {won ? (
          <Link href="/collection" prefetch={false} className="btn-primary">
            See my collection
          </Link>
        ) : null}
        {auction.isSeller && auction.status === 'EXPIRED' && auction.userCardId ? (
          <button type="button" onClick={() => onListAgain(auction)} className="btn-primary">
            List again
          </button>
        ) : null}
        <button type="button" onClick={onBack} className="btn-ghost">
          Back to the market
        </button>
      </div>
    </div>
  );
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
    pageUrl: card.pageUrl ?? wikipediaArticleUrl(card.wikiTitle),
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
    isSensitive: card.isSensitive,
    variant: card.variant,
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
    hasBid: true,
    myMaxBid: bid.myMaxBid ?? null,
    card: {
      id: bid.card.id,
      wikiTitle: bid.card.wikiTitle,
      displayTitle: bid.card.displayTitle,
      snippet: bid.card.snippet,
      extract: bid.card.extract,
      imageUrl: bid.card.imageUrl,
      rarity: bid.card.rarity as RarityTier,
      rarityLabel: bid.card.rarityLabel,
      raritySlug: RARITY_SLUGS[bid.card.rarity as RarityTier],
      atk: bid.card.atk,
      def: bid.card.def,
      power: bid.card.power,
      pageviews: bid.card.pageviews,
      isSensitive: bid.card.isSensitive,
      variant: bid.card.variant,
    },
  };
}

type BoardSort = AuctionSort;

/** Choices of the sort menu that also leave lots out, with what an empty board says. */
const NOTHING_LEFT: Partial<Record<BoardSort | 'best', string>> = {
  budget: 'Nothing within your budget',
  wished: 'Nothing from your wishlist',
  missing: 'You have every card on sale',
  friends: 'Your friends are not selling anything',
  sets: 'No card missing from a set is on sale',
};
/** The choices a link can open the board on. */
function askedSort(show: string | null | undefined): 'wished' | 'sets' | null {
  return show === 'wished' || show === 'sets' ? show : null;
}

type BoardTab = 'market' | 'listings' | 'bids' | 'won' | 'history';

/** What Back brings back (see `useKeptPlace`). */
interface KeptBoard {
  auctions: AuctionListing[];
  pages: number;
  rarity: RarityTier | null;
  sort: BoardSort;
  searchSort: BoardSort | 'best';
  search: string;
  tab: BoardTab;
  listingView: 'active' | 'sales';
  /** The open lot, and where its list was. */
  lot: AuctionListing | null;
  listScroll: number;
}

export function MarketplaceView({
  initialSearch = '',
  initialSort = 'ending',
}: { initialSearch?: string; initialSort?: AuctionSort } = {}) {
  const { kept, keep } = useKeptPlace<KeptBoard>('auctions');
  const { data: session, status } = useSession();
  const { coins, setCoins, isPro, refresh: refreshPlayer } = usePlayer();
  const setCoinsRef = useRef(setCoins);
  setCoinsRef.current = setCoins;

  const [gridSize, setGridSize] = useCardGridSize();
  // Without a place to go back to, the first lots as last seen show while they are read again.
  const playerId = session?.user?.id;
  // Not one of the reasons to read the lots: on a page load it arrives after they are asked for.
  const playerRef = useRef(playerId);
  playerRef.current = playerId;
  const [auctions, setAuctions] = useState<AuctionListing[]>(
    () =>
      kept?.auctions ??
      (initialSearch || initialSort !== 'ending'
        ? null
        : lastAnswer<AuctionListing[]>('auctions', playerId)
      )?.filter((lot) => new Date(lot.expiresAt).getTime() > serverNow()) ??
      [],
  );
  const drawnLots = useFirstFew(auctions, kept !== null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(serverNow);

  const [rarity, setRarity] = useState<RarityTier | null>(kept?.rarity ?? null);
  const [boardSort, setBoardSort] = useState<BoardSort>(kept?.sort ?? initialSort);
  const [search, setSearch] = useState(kept?.search ?? initialSearch);
  const debouncedSearch = useDebouncedValue(search);
  const { sort, setSort, searchSort, bestOption } = useSearchSort(
    debouncedSearch,
    boardSort,
    setBoardSort,
    kept?.searchSort,
  );
  // A notice links to its card with `?q=`. The address is cleared once read, so
  // the same link works again after the player has moved on.
  const query = useSearchParams();
  const { notify } = useToast();
  const askedLot = query?.get('lot') ?? null;
  const askedSearch = query?.get('q') ?? null;
  const askedShow = askedSort(query?.get('show'));
  const askedSales = query?.get('tab') === 'sales';
  const askedWon = query?.get('tab') === 'won';
  const askedListings = query?.get('tab') === 'listings';
  useEffect(() => {
    if (!askedSales && !askedWon && !askedListings) return;
    if (askedWon) setTab('won');
    else {
      setTab('listings');
      setListingView(askedSales ? 'sales' : 'active');
    }
    setBidTarget(null);
    window.history.replaceState(window.history.state, '', '/auctions');
  }, [askedSales, askedWon, askedListings]);
  // From the wishlist or the sets: the lots of those cards, whatever the board showed before.
  useEffect(() => {
    if (!askedShow) return;
    setTab('market');
    setSearch('');
    setRarity(null);
    setBoardSort(askedShow);
    setBidTarget(null);
    window.history.replaceState(window.history.state, '', '/auctions');
  }, [askedShow]);
  useEffect(() => {
    if (!askedSearch) return;
    setSearch(askedSearch);
    // A rarity picked earlier would hide the card the notice is about.
    setRarity(null);
    setTab('market');
    setBidTarget(null);
    window.history.replaceState(window.history.state, '', '/auctions');
  }, [askedSearch]);

  const [bidTarget, setBidTarget] = useState<AuctionListing | null>(kept?.lot ?? null);
  useBackToClose(bidTarget !== null, () => setBidTarget(null));
  // A lot replaces the list: leaving it returns to the same place in the list.
  const listScroll = useRef(kept?.listScroll ?? 0);
  const lotOpen = bidTarget !== null;
  const openedLot = useRef(kept?.lot?.id ?? '');
  const openLot = useCallback((lot: AuctionListing) => {
    openedLot.current = lot.id;
    listScroll.current = window.scrollY;
    setBidTarget(lot);
  }, []);
  /** The open lot changed: its tile in the list behind it follows at once. */
  const showLot = useCallback((lot: AuctionListing) => {
    setBidTarget(lot);
    setAuctions((current) => current.map((entry) => (entry.id === lot.id ? lot : entry)));
  }, []);
  const lotWasOpen = useRef(lotOpen);
  useLayoutEffect(() => {
    if (lotOpen === lotWasOpen.current) return;
    lotWasOpen.current = lotOpen;
    // Back in the list, the keyboard goes on from the lot it opened.
    if (!lotOpen && document.activeElement === document.body)
      document
        .querySelector<HTMLElement>(
          `[data-lot="${CSS.escape(openedLot.current)}"] [data-wiki-card]`,
        )
        ?.focus({ preventScroll: true });
    const target = lotOpen ? 0 : listScroll.current;
    const apply = () => window.scrollTo(0, target);
    apply();
    // After Back the browser puts its own remembered position on the next
    // frame, which is the top of the lot: ours has to come last.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(apply);
    });
    return () => cancelAnimationFrame(frame);
  }, [lotOpen]);
  const [details, setDetails] = useState<AuctionListing | null>(null);
  const [createCard, setCreateCard] = useState<DisplayCard | null>(null);
  /** The price nobody paid, when a lot is listed again. */
  const [lastPrice, setLastPrice] = useState<number>();
  const listAgain = useCallback((lot: AuctionListing) => {
    if (!lot.userCardId) return;
    setCreateCard({ ...toDisplayCardFromAuctionCard(lot.card), userCardId: lot.userCardId });
    setLastPrice(lot.startingBid);
    setShowCreate(true);
  }, []);
  const [showCreate, setShowCreate] = useState(false);
  const [tab, setTab] = useState<BoardTab>(kept?.tab ?? 'market');
  const [listingView, setListingView] = useState<'active' | 'sales'>(kept?.listingView ?? 'active');

  const [myListings, setMyListings] = useState<AuctionListing[]>([]);
  /** Recent lots nobody bid on, whose card can go up again. */
  const [unsold, setUnsold] = useState<AuctionListing[]>([]);
  /** Until a read works, the tab shows no count rather than a false 0. */
  const [listingsKnown, setListingsKnown] = useState(false);
  const [pastSales, setPastSales] = useState<AuctionListing[] | null>(null);
  const [salesHasMore, setSalesHasMore] = useState(false);
  const [listingsLoading, setListingsLoading] = useState(false);
  const [salesLoading, setSalesLoading] = useState(false);
  const [bids, setBids] = useState<MyBidsResult | null>(null);
  const [bidsLoading, setBidsLoading] = useState(false);
  const bidsLoadedAt = useRef(0);
  const [activeBidsLoadingMore, setActiveBidsLoadingMore] = useState(false);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [marketStats, setMarketStats] = useState<MarketStats | null>(null);
  const [marketStatsError, setMarketStatsError] = useState<string | null>(null);
  const [marketStatsLoading, setMarketStatsLoading] = useState(false);
  const [marketStatsRetry, setMarketStatsRetry] = useState(0);
  // Folded by default: the 30-day stats load only once a player opens them.
  const [marketStatsOpen, setMarketStatsOpen] = useState(false);

  const isSignedIn = Boolean(session?.user);
  // A ref, so the session arriving does not load the board a second time.
  const isSignedInRef = useRef(isSignedIn);
  isSignedInRef.current = isSignedIn;

  // Filters can change faster than the board loads: only the newest request
  // may write the board. Settling runs at most every 30 seconds, so a filter
  // change does not wait on it each time.
  // "Load more" pages on screen: a refresh reloads them all, so placing a bid
  // never sends the player back to the first page.
  const boardPagesRef = useRef(kept?.pages ?? 1);
  const boardIsKept = useRef(kept !== null);
  useEffect(() => {
    keep({
      auctions,
      pages: boardPagesRef.current,
      rarity,
      sort: boardSort,
      searchSort,
      search: debouncedSearch,
      tab,
      listingView,
      lot: bidTarget,
      listScroll: listScroll.current,
    });
  });
  const [boardHasMore, setBoardHasMore] = useState(false);
  const [boardLoadingMore, setBoardLoadingMore] = useState(false);
  // Counts the reads of the board that closed at least one lot.
  const [settledRound, setSettledRound] = useState(0);
  const boardRequestRef = useRef(0);
  const lastSettleRef = useRef(0);
  const boardLoadedAt = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++boardRequestRef.current;
    try {
      const pages = await Promise.all(
        Array.from({ length: boardPagesRef.current }, (_, page) =>
          listAuctions({
            rarity,
            sort,
            q: debouncedSearch,
            limit: BOARD_PAGE,
            ...(page > 0 ? { offset: page * BOARD_PAGE } : {}),
          }),
        ),
      );
      // Close the lots that are due, without holding up the board: it leaves
      // ended lots out anyway, and a busy close can take several seconds.
      if (pages[0]?.lotsDue && Date.now() - lastSettleRef.current > 30_000) {
        lastSettleRef.current = Date.now();
        void settleAuctions()
          .then(async (settled) => {
            if (settled.count === 0 || !isSignedInRef.current) return;
            setSettledRound((round) => round + 1);
            const balance = await getCollection({ limit: 0 });
            setCoinsRef.current(balance.coins);
          })
          .catch(() => {
            /* offline or anonymous - the board matters more */
          });
      }
      if (request !== boardRequestRef.current) return;
      if (!rarity && sort === 'ending' && !debouncedSearch) {
        keepAnswer('auctions', playerRef.current, pages[0]?.auctions ?? []);
      }
      // Drawing 60 lots at once held up the letters being typed on slow phones.
      startTransition(() => {
        setAuctions(uniqueLots(pages.flatMap((page) => page.auctions)));
        setBoardHasMore(pages.at(-1)?.hasMore ?? false);
        setError(null);
      });
      boardLoadedAt.current = Date.now();
    } catch (cause) {
      if (request !== boardRequestRef.current) return;
      setError(errorMessage(cause, 'Could not load the auction house.'));
    } finally {
      // With the lots, or an empty board would show for a moment.
      if (request === boardRequestRef.current) startTransition(() => setIsLoading(false));
    }
  }, [rarity, sort, debouncedSearch]);

  useEffect(() => {
    if (boardIsKept.current) boardIsKept.current = false;
    else boardPagesRef.current = 1;
    setIsLoading(true);
    void refresh();
  }, [refresh]);

  const loadMoreLots = useCallback(async () => {
    setBoardLoadingMore(true);
    const request = ++boardRequestRef.current;
    try {
      const page = await listAuctions({
        rarity,
        sort,
        q: debouncedSearch,
        limit: BOARD_PAGE,
        offset: boardPagesRef.current * BOARD_PAGE,
      });
      if (request !== boardRequestRef.current) return;
      boardPagesRef.current += 1;
      setAuctions((current) => uniqueLots([...current, ...page.auctions]));
      setBoardHasMore(page.hasMore ?? false);
      setError(null);
    } catch (cause) {
      if (request === boardRequestRef.current) {
        // "error" only shows on an empty board: here the button would seem to do nothing.
        notify(errorMessage(cause, 'Could not load more auctions.'));
      }
    } finally {
      setBoardLoadingMore(false);
    }
  }, [rarity, sort, debouncedSearch, notify]);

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
    let last = serverNow();
    const timer = setInterval(() => {
      const current = serverNow();
      if (hasSecondsCountdown.current || Math.abs(current - last) >= COUNTDOWN_TICK_MS) {
        last = current;
        setNow(current);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (tab !== 'market' || !marketStatsOpen || marketStats) return;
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
  }, [tab, marketStatsOpen, marketStats, marketStatsRetry]);

  const listedCopyIds = useMemo(() => new Set(auctions.map((a) => a.userCardId)), [auctions]);

  const refreshListings = useCallback(async () => {
    setListingsLoading(true);
    try {
      try {
        const settled = await settleAuctions();
        if (settled.count > 0) {
          const balance = await getCollection({ limit: 0 });
          setCoinsRef.current(balance.coins);
        }
      } catch {
        // Listing data remains useful when settlement or balance sync is unavailable.
      }
      const board = await listAuctions({ mine: true, unsold: true, sort: 'ending', limit: 60 });
      setMyListings(board.auctions);
      setUnsold(board.unsold ?? []);
      setListingsKnown(true);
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
      setSalesHasMore(board.hasMore ?? false);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load your past sales.'));
    } finally {
      setSalesLoading(false);
    }
  }, [notify]);

  const loadMoreSales = useCallback(async () => {
    setSalesLoading(true);
    try {
      const page = await listAuctions({
        mine: true,
        pastSales: true,
        limit: 60,
        offset: pastSales?.length ?? 0,
      });
      setPastSales((current) => uniqueLots([...(current ?? []), ...page.auctions]));
      setSalesHasMore(page.hasMore ?? false);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load older sales.'));
    } finally {
      setSalesLoading(false);
    }
  }, [pastSales?.length, notify]);

  const refreshBids = useCallback(async () => {
    setBidsLoading(true);
    try {
      const fresh = await getMyBids();
      setBids((current) => mergeFreshBids(current, fresh));
      bidsLoadedAt.current = Date.now();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load your bids.'));
    } finally {
      setBidsLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    const refreshSalesOnNotification = () => {
      void refresh();
      void refreshPastSales();
      void refreshListings();
      void refreshBids();
    };
    window.addEventListener(PLAYER_AUCTION_SALE_EVENT, refreshSalesOnNotification);
    return () => window.removeEventListener(PLAYER_AUCTION_SALE_EVENT, refreshSalesOnNotification);
  }, [refresh, refreshPastSales, refreshListings, refreshBids]);

  // Lots just closed: the bids read at the same moment still show them as running.
  useEffect(() => {
    if (settledRound === 0) return;
    void refreshBids();
    void refreshListings();
  }, [settledRound, refreshBids, refreshListings]);

  // When the clock of a lot on screen runs out, the list is read again: it was sold,
  // or a bid in the last seconds gave it another minute.
  const onScreen =
    tab === 'market' ? auctions : tab === 'listings' ? myListings : (bids?.active ?? []);
  // A lot counts for 3 more seconds, so the read below is not called off as its clock hits zero.
  const nextClose = Math.min(
    ...onScreen
      .map((lot) => new Date(lot.expiresAt).getTime())
      .filter((close) => close > now - 3_000),
  );
  // Prices and clocks on the tiles move as bids land, for everyone looking.
  useLotStream(isSignedIn && !lotOpen && !isLoading ? onScreen.map(lotId) : [], false, (lot) => {
    if (lot.status !== 'ACTIVE') return;
    const shown = onScreen.find((entry) => lotId(entry) === lot.id);
    if (shown && lostLead(shown, lot, session?.user?.id))
      window.dispatchEvent(new Event(NOTICES_DUE_EVENT));
    startTransition(() => {
      setAuctions((current) => followPrice(current, lot));
      setMyListings((current) => followPrice(current, lot));
      setBids((current) => followMyBid(current, lot));
    });
  });
  const readClosed = () => {
    if (document.hidden) return;
    lastSettleRef.current = 0;
    void refresh();
    if (tab === 'bids') void refreshBids();
    if (tab === 'listings') void refreshListings();
    if (tab !== 'market') void refreshPlayer();
  };
  const readClosedRef = useRef(readClosed);
  readClosedRef.current = readClosed;
  useEffect(() => {
    if (!Number.isFinite(nextClose) || lotOpen) return;
    const wait = nextClose - serverNow() + 1_500;
    if (wait > LONGEST_CLOSE_WAIT_MS) return;
    const timer = window.setTimeout(() => readClosedRef.current(), Math.max(wait, 0));
    return () => window.clearTimeout(timer);
  }, [nextClose, lotOpen]);

  // The lists are read again once the player leaves the lot they bid on. Reading them after every
  // bid, out of sight, slowed the next bid down.
  const bidWhileOpen = useRef(false);
  useEffect(() => {
    if (lotOpen || !bidWhileOpen.current) return;
    bidWhileOpen.current = false;
    void refresh();
    void refreshBids();
  }, [lotOpen, refresh, refreshBids]);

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
        if (cancelled) return;
        setMyListings(board.auctions);
        setListingsKnown(true);
      })
      .catch(() => {
        // The listings tab loads (and reports errors) on its own when opened.
      });
    void getMyBids()
      .then((result) => {
        if (cancelled) return;
        setBids((current) => current ?? result);
        bidsLoadedAt.current = Date.now();
      })
      .catch(() => {
        // The bids tabs load (and report errors) on their own when opened.
      });
    return () => {
      cancelled = true;
    };
  }, [isSignedIn]);

  // A notice or a friend's message leads to one lot: it opens by itself.
  useEffect(() => {
    if (!askedLot || !isSignedIn) return;
    window.history.replaceState(window.history.state, '', '/auctions');
    const missing = (text = 'This auction can’t be found.') => {
      setBidTarget(null);
      notify(text);
    };
    if (!/^[a-z0-9]{20,40}$/.test(askedLot)) return missing();
    void listAuctions({ id: askedLot }).then(
      ({ auctions: [lot] }) => (lot ? openLot(lot) : missing()),
      (cause: unknown) => missing(errorMessage(cause, 'Could not open this auction.')),
    );
  }, [askedLot, isSignedIn, notify, openLot]);

  // Opening a tab lazily loads its data once; bidding refreshes the board
  // and the bids dashboard together, so every section stays current with
  // no manual refresh control.
  useEffect(() => {
    if (tab === 'listings' && listingView === 'active') void refreshListings();
    if (tab === 'listings' && listingView === 'sales') void refreshPastSales();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, listingView]);

  // Again on a later visit to a bids tab, or on coming back to the browser tab:
  // somebody may have outbid the player since.
  useEffect(() => {
    if (tab !== 'bids' && tab !== 'won' && tab !== 'history') return;
    const freshen = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - bidsLoadedAt.current > BIDS_FRESH_MS) void refreshBids();
    };
    freshen();
    document.addEventListener('visibilitychange', freshen);
    return () => document.removeEventListener('visibilitychange', freshen);
  }, [tab, refreshBids]);

  // The same for the market and the player's own lots: a phone picked up hours later
  // still showed the prices of the morning.
  useEffect(() => {
    if (tab !== 'market' && tab !== 'listings') return;
    const freshen = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - boardLoadedAt.current <= BIDS_FRESH_MS) return;
      void refresh();
      if (tab === 'listings') void refreshListings();
    };
    document.addEventListener('visibilitychange', freshen);
    return () => document.removeEventListener('visibilitychange', freshen);
  }, [tab, refresh, refreshListings]);

  // For an answer that arrives after the player changed the filters.
  const latestRefresh = useRef(refresh);
  useEffect(() => {
    latestRefresh.current = refresh;
  }, [refresh]);

  const cancelListing = useCallback(
    async (auctionId: string) => {
      // Drop it at once so the cancelled lot doesn't linger until the answer comes.
      setMyListings((current) => current.filter((listing) => listing.id !== auctionId));
      try {
        await cancelAuction(auctionId);
        notify('Listing cancelled.', 'success');
        await Promise.all([latestRefresh.current(), refreshListings()]);
      } catch (cause) {
        notify(errorMessage(cause, 'Could not cancel the listing.'));
        // Still for sale, or gone after all: the lists say which.
        await Promise.all([latestRefresh.current(), refreshListings()]);
      }
    },
    [refreshListings, notify],
  );

  if (status === 'loading') return <MarketplaceOutline size={gridSize} />;

  if (!isSignedIn) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <Store className="h-10 w-10 text-ink-muted" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to enter the Auction House</h2>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link
            href={`/login?callbackUrl=${askedLot ? encodeURIComponent(auctionLotPath(askedLot)) : '/auctions'}`}
            className="btn-primary"
          >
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

  // Card size and Sell sit with the filters on the market tab, and under the
  // tabs elsewhere, so the top of the page starts straight with the tabs.
  // With no card in the tab, there is nothing for the size buttons to change.
  const shownCards =
    tab === 'listings'
      ? listingView === 'sales'
        ? (pastSales?.length ?? 0)
        : myListings.length
      : tab === 'bids'
        ? (bids?.active.length ?? 0)
        : tab === 'won'
          ? bids
            ? wonBids(bids).length
            : 0
          : tab === 'history'
            ? (bids?.history.length ?? 0)
            : 1;
  const sellButton = (
    <button
      type="button"
      onClick={() => {
        setCreateCard(null);
        setLastPrice(undefined);
        setShowCreate(true);
      }}
      aria-label="Sell a card"
      className="btn-primary min-h-9 gap-1.5 whitespace-nowrap px-4 py-0 text-sm max-sm:gap-1 max-sm:px-2.5"
    >
      <Plus className="h-4 w-4" aria-hidden />
      <span>
        Sell<span className="max-sm:hidden"> a card</span>
      </span>
    </button>
  );

  return (
    <div className="space-y-6">
      {bidTarget ? (
        <AuctionPage
          key={bidTarget.id}
          auction={bidTarget}
          balance={coins}
          onBack={() => setBidTarget(null)}
          onListAgain={listAgain}
          onBid={(next) => {
            showLot(next);
            bidWhileOpen.current = true;
          }}
          onBalance={setCoins}
          onCancel={() => {
            void cancelListing(bidTarget.id);
            setBidTarget(null);
          }}
          onUpdate={(next) => {
            showLot(next);
            // It just closed: the lists behind this page still show it running.
            if (bidTarget.status === 'ACTIVE' && next.status !== 'ACTIVE') {
              void refresh();
              void refreshBids();
              void refreshListings();
            }
          }}
        />
      ) : (
        <>
          <div
            className={SECTION_TABS}
            role="tablist"
            aria-label="Auction sections"
            onKeyDown={moveWithArrows}
          >
            <SectionTab active={tab === 'market'} onClick={() => setTab('market')} label="Market" />
            <SectionTab
              active={tab === 'listings'}
              onClick={() => setTab('listings')}
              label="My listings"
              shortLabel="Listings"
              count={
                listingsKnown
                  ? `${myListings.length}/${isPro ? TIER_LIMITS.PRO.maxActiveAuctions : TIER_LIMITS.FREE.maxActiveAuctions}`
                  : undefined
              }
            />
            <SectionTab
              active={tab === 'bids'}
              onClick={() => setTab('bids')}
              label="My bids"
              shortLabel="Bids"
              count={bids?.activeCount}
            />
            <SectionTab
              active={tab === 'won'}
              onClick={() => setTab('won')}
              label="Won"
              count={bids?.wonCount}
            />
            <SectionTab
              active={tab === 'history'}
              onClick={() => setTab('history')}
              label="History"
              count={bids?.historyCount}
            />
          </div>

          {tab === 'market' ? (
            <>
              <MarketAnalytics
                open={marketStatsOpen}
                onToggle={() => setMarketStatsOpen((value) => !value)}
                stats={marketStats}
                loading={marketStatsLoading}
                error={marketStatsError}
                onRetry={() => setMarketStatsRetry((value) => value + 1)}
              />
              {/* ---------------------------------------------------------- Toolbar */}
              {/* Phones: search, then sort, card size and Sell on one line, then rarities.
                  Tablets: all of the first two on one line. */}
              <div className="panel flex flex-wrap items-end gap-3 p-4 max-sm:items-center max-sm:gap-x-1.5">
                <div className="min-w-[13rem] flex-1 max-sm:min-w-0 max-sm:basis-full">
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                      aria-hidden
                    />
                    <input
                      type="search"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Search auctions"
                      aria-label="Search auctions"
                      className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div className="ml-auto flex items-center gap-2 max-sm:min-w-[5.5rem] max-sm:flex-1">
                  <SelectMenu
                    label="Sort auctions"
                    className="max-sm:flex-1"
                    value={sort}
                    onChange={setSort}
                    icon={ArrowUpDown}
                    options={[
                      ...bestOption,
                      { value: 'ending', label: 'Ending soon', shortLabel: 'Ending' },
                      { value: 'recent', label: 'Recently listed', shortLabel: 'Recent' },
                      { value: 'lowest', label: 'Lowest bid', shortLabel: 'Lowest' },
                      { value: 'highest', label: 'Highest bid', shortLabel: 'Highest' },
                      { value: 'budget', label: 'Within my budget', shortLabel: 'Budget' },
                      { value: 'wished', label: 'On my wishlist', shortLabel: 'Wishlist' },
                      { value: 'missing', label: 'Not in my collection', shortLabel: 'Missing' },
                      { value: 'sets', label: 'Missing from a set', shortLabel: 'Sets' },
                      { value: 'friends', label: 'Sold by friends', shortLabel: 'Friends' },
                    ]}
                  />
                </div>
                <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-3 max-lg:contents">
                  <div className="w-full min-w-0 max-lg:order-last lg:w-auto lg:flex-1">
                    <RarityFilters
                      selected={new Set(rarity ? [rarity] : [])}
                      onToggle={(tier) => setRarity(rarity === tier ? null : tier)}
                      onClear={() => setRarity(null)}
                      label="Filter by rarity"
                      shortOnPhones
                    />
                  </div>
                  <div className="ml-auto flex items-center gap-2">
                    {shownCards > 0 ? (
                      <CardGridSizeControl size={gridSize} onChange={setGridSize} />
                    ) : null}
                    {sellButton}
                  </div>
                </div>
              </div>

              {error && auctions.length > 0 ? (
                <p
                  role="alert"
                  className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
                >
                  {error}
                </p>
              ) : null}

              {/* -------------------------------------------------------------- Grid */}
              {isLoading && auctions.length === 0 ? (
                <CardGridLoading size={gridSize} label="Loading auctions" />
              ) : auctions.length > 0 ? (
                <ul className={cardGridClassName(gridSize)}>
                  {drawnLots.map((auction) => (
                    <li key={auction.id} className={LISTING_TILE} data-lot={auction.id}>
                      <LotFace auction={auction} gridSize={gridSize} onOpen={openLot} />
                      <AuctionMeta auction={auction} now={now} />
                    </li>
                  ))}
                </ul>
              ) : error ? (
                <LoadError message={error} onRetry={refresh} />
              ) : debouncedSearch.trim() || rarity || NOTHING_LEFT[sort] ? (
                <EmptyState
                  icon={<Gavel className="h-9 w-9 text-ink-muted" aria-hidden />}
                  title={
                    debouncedSearch.trim()
                      ? 'Not at auction right now'
                      : ((rarity ? undefined : NOTHING_LEFT[sort]) ?? 'No auctions match')
                  }
                  action={
                    <div className="space-y-4">
                      {debouncedSearch.trim() && !NOTHING_LEFT[sort] && playerId ? (
                        <WishFromSearch
                          query={debouncedSearch.trim()}
                          rarity={rarity}
                          playerId={playerId}
                        />
                      ) : null}
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => {
                          setSearch('');
                          setRarity(null);
                          if (NOTHING_LEFT[sort]) setBoardSort('ending');
                        }}
                      >
                        Clear filters
                      </button>
                    </div>
                  }
                />
              ) : (
                <EmptyState
                  icon={<Gavel className="h-9 w-9 text-ink-muted" aria-hidden />}
                  title="No auctions right now"
                  description="Sell a card to start one."
                />
              )}
              {boardHasMore && auctions.length > 0 ? (
                <div className="flex justify-center">
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={boardLoadingMore || isLoading}
                    onClick={() => void loadMoreLots()}
                  >
                    {boardLoadingMore ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    ) : null}
                    Load more
                  </button>
                </div>
              ) : null}
            </>
          ) : null}

          {tab === 'listings' ? (
            <MyListingsPanel
              sellButton={sellButton}
              gridSize={gridSize}
              listings={myListings}
              unsold={unsold}
              onListAgain={listAgain}
              pastSales={pastSales ?? []}
              salesKnown={pastSales !== null}
              salesHasMore={salesHasMore}
              onMoreSales={() => void loadMoreSales()}
              view={listingView}
              onViewChange={setListingView}
              salesLoading={salesLoading}
              isLoading={listingsLoading}
              now={now}
              onOpenAuction={openLot}
              onOpenDetails={setDetails}
            />
          ) : null}

          {tab === 'bids' ? (
            <LiveBidsSection
              onBrowse={() => setTab('market')}
              gridSize={gridSize}
              bids={bids?.active ?? null}
              isLoading={bidsLoading}
              hasMore={Boolean(bids?.activeCursor)}
              isLoadingMore={activeBidsLoadingMore}
              onLoadMore={() => void loadMoreActiveBids()}
              now={now}
              onOpenBid={(bid) => openLot(myBidToListing(bid))}
            />
          ) : null}

          {tab === 'won' ? (
            <WonBidsSection
              onBrowse={() => setTab('market')}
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
              onBrowse={() => setTab('market')}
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
          owner={listedCopy(details)}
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
          title="Choose a card to sell"
          forSale
          excludedIds={listedCopyIds}
          onClose={() => setShowCreate(false)}
          onSelect={(card) => setCreateCard(card)}
          emptyMessage={
            <>
              <p>No card to sell right now.</p>
              <Link href="/pack" className="btn-primary mt-3 inline-flex">
                Open a pack
              </Link>
            </>
          }
        />
      ) : null}
      {showCreate && createCard ? (
        <AuctionListingModal
          onChooseAnother={lastPrice === undefined ? () => setCreateCard(null) : undefined}
          initialCard={createCard}
          initialPrice={lastPrice}
          listedCopyIds={listedCopyIds}
          activeCount={myListings.length}
          maxActive={isPro ? TIER_LIMITS.PRO.maxActiveAuctions : TIER_LIMITS.FREE.maxActiveAuctions}
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false);
            setBidTarget(null);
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
  shortLabel,
  count,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  /** Phones: a shorter word, and the count on its own line, so every tab fits. */
  shortLabel?: string;
  count?: string | number;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      aria-label={count === undefined ? label : `${label} (${count})`}
      onClick={onClick}
      className={cn(sectionTab(active), 'max-sm:px-1 max-sm:text-[13px]')}
    >
      {shortLabel ? (
        <>
          <span className="sm:hidden">{shortLabel}</span>
          <span className="max-sm:hidden">{label}</span>
        </>
      ) : (
        label
      )}
      {count === undefined ? (
        // Keeps the line the count will take, so the page does not move down when it comes.
        shortLabel ? (
          <span aria-hidden className="text-[11px] leading-tight max-sm:block sm:hidden">
            &nbsp;
          </span>
        ) : null
      ) : count === 0 ? null : (
        <span className="ml-1.5 font-mono text-xs tabular-nums max-sm:ml-0 max-sm:block max-sm:text-[11px] max-sm:leading-tight">
          {count}
        </span>
      )}
    </button>
  );
}

/** Remembered: the countdowns tick every second, the cards above them do not change. */
const LotFace = memo(function LotFace({
  auction,
  gridSize,
  onOpen,
}: {
  auction: AuctionListing;
  gridSize: CardGridSize;
  onOpen: (auction: AuctionListing) => void;
}) {
  return (
    <div className="relative">
      <WikiCard
        size={cardContentSize(gridSize)}
        gridDensity={gridSize}
        card={toDisplayCardFromAuctionCard(auction.card)}
        onSelect={() => onOpen(auction)}
      />
      <BidBadge auction={auction} />
    </div>
  );
});

/** A soft frame per lot, so neighbouring listings read as separate items. */
const LISTING_TILE =
  'flex flex-col gap-2 rounded-2xl border border-surface-border bg-[var(--panel)] p-2 shadow-sm';

/** The bidder's own limit, which viewers of a stream must not read: they could bid right up to it. */
function AutomaticBid({ max }: { max: number }) {
  const [streaming] = useStreamingMode();
  return <>{streaming ? 'Automatic bid on' : `Automatic bid up to ${formatNumber(max)}`}</>;
}

/**
 * Where the viewer stands on a lot they bid on: in the lead, or who leads
 * instead. Nothing for lots they never bid on.
 */
function BidStanding({ auction, className }: { auction: AuctionListing; className?: string }) {
  if (auction.isSeller) return null;
  if (auction.isHighestBidder) {
    return (
      <p className={cn('font-medium text-green-700 dark:text-green-400', className)}>
        You’re the top bidder
      </p>
    );
  }
  if (!auction.hasBid || !auction.highestBidder) return null;
  return (
    <p className={cn('text-amber-700 dark:text-amber-300', className)}>
      Outbid by{' '}
      <span translate="no" className="font-medium">
        {auction.highestBidder.username}
      </span>
    </p>
  );
}

/**
 * Corner badge on lots the viewer bid on, so every tile keeps the same
 * footer height. The lot page names the rival who outbid them.
 */
function BidBadge({ auction }: { auction: AuctionListing }) {
  if (auction.isSeller) return null;
  const leading = auction.isHighestBidder;
  if (!leading && !auction.hasBid) return null;
  return (
    <span
      className={cn(
        'pointer-events-none absolute right-1 top-1 z-30 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-semibold shadow-sm ring-1 ring-inset sm:right-2 sm:top-2 sm:px-2',
        leading
          ? 'bg-emerald-50 text-emerald-700 ring-emerald-500/40 dark:bg-emerald-950/90 dark:text-emerald-300'
          : 'bg-amber-50 text-amber-700 ring-amber-500/40 dark:bg-amber-950/90 dark:text-amber-300',
      )}
    >
      {leading ? 'Top bidder' : 'Outbid'}
    </span>
  );
}

/** Phones: three narrow tiles in a row, so the clock beside the time is label enough. */
function TileTimeLeft({ expiresAt, now }: { expiresAt: string; now: number }) {
  return (
    <div className="shrink-0 max-sm:flex max-sm:items-center max-sm:gap-1">
      <p className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-ink-muted">
        <Timer className="h-3 w-3" aria-hidden />
        <span className="max-sm:sr-only">Time left</span>
      </p>
      <p
        className={cn(
          'text-sm font-medium tabular-nums sm:mt-0.5',
          lastMinute(expiresAt, now) ? 'text-amber-700 dark:text-amber-300' : 'text-ink-secondary',
        )}
      >
        {timeLeft(expiresAt, now)}
      </p>
    </div>
  );
}

function AuctionMeta({ auction, now }: { auction: AuctionListing; now: number }) {
  const hasBids = auction.currentBid > 0;
  return (
    <div className="space-y-1.5 px-1 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <p className="whitespace-nowrap text-[11px] text-ink-muted">
            {hasBids ? 'Current bid' : 'Starting at'}
          </p>
          <p className="mt-0.5 inline-flex items-center gap-1 text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
            <WikicoinIcon className="h-4 w-4" />
            {formatNumber(hasBids ? auction.currentBid : auction.startingBid)}
          </p>
        </div>
        <TileTimeLeft expiresAt={auction.expiresAt} now={now} />
      </div>
      {auction.isSeller ? (
        <p className="truncate text-ink-muted">
          <span className="max-sm:hidden">Your listing</span>
          <span className="sm:hidden">Yours</span> · {auction.bidsCount} bid
          {auction.bidsCount === 1 ? '' : 's'}
        </p>
      ) : (
        <p className="truncate text-ink-muted">
          <span className="max-[389px]:sr-only">By </span>
          <span translate="no" className="text-ink-secondary">
            {auction.seller.username}
          </span>
        </p>
      )}
    </div>
  );
}

/** Footer for auctions that already ended: what it sold for (or did not), and who by. */
function EndedMeta({
  sold,
  soldLabel = 'Sold for',
  unsoldLabel = 'Not sold',
  amount,
  received,
  endedAt,
  byLine,
}: {
  sold: boolean;
  soldLabel?: string;
  unsoldLabel?: string;
  amount: number;
  /** What the seller got of `amount`, on their own sales. */
  received?: number;
  endedAt: string;
  byLine?: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5 px-1 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <p className="whitespace-nowrap text-[11px] text-ink-muted">
            {sold ? soldLabel : unsoldLabel}
          </p>
          <p
            className={cn(
              'mt-0.5 inline-flex items-center gap-1 text-sm font-semibold tabular-nums',
              sold ? 'text-emerald-700 dark:text-emerald-300' : 'text-ink-muted',
            )}
          >
            <WikicoinIcon className="h-4 w-4" />
            {formatNumber(amount)}
          </p>
        </div>
        <div className="shrink-0">
          <p className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-ink-muted">
            <Timer className="h-3 w-3" aria-hidden />
            Ended
          </p>
          <p className="mt-0.5 whitespace-nowrap text-sm font-medium text-ink-secondary">
            {formatDayShort(endedAt)}
          </p>
        </div>
      </div>
      {received === undefined ? null : (
        <p className="truncate text-ink-muted">You received {formatNumber(received)}</p>
      )}
      {byLine ? <p className="truncate text-ink-muted">{byLine}</p> : null}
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
  unsold,
  onListAgain,
  pastSales,
  salesKnown,
  salesHasMore,
  onMoreSales,
  view,
  sellButton,
  onViewChange,
  salesLoading,
  isLoading,
  now,
  onOpenAuction,
  onOpenDetails,
}: {
  gridSize: CardGridSize;
  listings: AuctionListing[];
  unsold: AuctionListing[];
  onListAgain: (auction: AuctionListing) => void;
  pastSales: AuctionListing[];
  salesKnown: boolean;
  salesHasMore: boolean;
  onMoreSales: () => void;
  view: 'active' | 'sales';
  sellButton: React.ReactNode;
  onViewChange: (view: 'active' | 'sales') => void;
  salesLoading: boolean;
  isLoading: boolean;
  now: number;
  onOpenAuction: (auction: AuctionListing) => void;
  onOpenDetails: (auction: AuctionListing) => void;
}) {
  const showingSales = view === 'sales';
  const refreshing = showingSales ? salesLoading : isLoading;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div
          className={SECTION_TABS}
          role="tablist"
          aria-label="Your listings"
          onKeyDown={moveWithArrows}
        >
          <SectionTab
            active={!showingSales}
            onClick={() => onViewChange('active')}
            label="Active"
            count={listings.length}
          />
          <SectionTab
            active={showingSales}
            onClick={() => onViewChange('sales')}
            label="Past sales"
            count={
              salesKnown ? (salesHasMore ? `${pastSales.length}+` : pastSales.length) : undefined
            }
          />
        </div>
        {sellButton}
      </div>
      {refreshing && (showingSales ? pastSales.length === 0 : listings.length === 0) ? (
        <div className="panel flex h-48 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
          <span className="sr-only">
            {showingSales ? 'Loading past sales' : 'Loading active listings'}
          </span>
        </div>
      ) : showingSales && pastSales.length > 0 ? (
        <ul className={cardGridClassName(gridSize)}>
          {pastSales.map((auction) => (
            <li key={auction.id} className={LISTING_TILE}>
              <WikiCard
                size={cardContentSize(gridSize)}
                gridDensity={gridSize}
                card={toDisplayCardFromAuctionCard(auction.card)}
                onSelect={() => onOpenDetails(auction)}
              />
              <EndedMeta
                sold
                amount={auction.currentBid}
                received={auction.saleFee ? auction.currentBid - auction.saleFee : undefined}
                endedAt={auction.expiresAt}
                byLine={
                  auction.highestBidder ? (
                    <>
                      Sold to{' '}
                      <span translate="no" className="text-ink-secondary">
                        {auction.highestBidder.username}
                      </span>
                    </>
                  ) : null
                }
              />
            </li>
          ))}
          {salesHasMore ? (
            <li className="col-span-full flex justify-center">
              <button
                type="button"
                onClick={onMoreSales}
                disabled={salesLoading}
                className="btn-ghost"
              >
                Load more
              </button>
            </li>
          ) : null}
        </ul>
      ) : !showingSales && listings.length > 0 ? (
        <ul className={cardGridClassName(gridSize)}>
          {listings.map((auction) => (
            <li key={auction.id} className={LISTING_TILE}>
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
          icon={<Trophy className="h-9 w-9 text-ink-muted" aria-hidden />}
          title="No sales yet"
        />
      ) : (
        <EmptyState
          icon={<Store className="h-9 w-9 text-ink-muted" aria-hidden />}
          title="No active listings"
        />
      )}
      {!showingSales && unsold.length > 0 ? (
        <section aria-labelledby="unsold-lots" className="space-y-3 pt-2">
          <h2 id="unsold-lots" className="text-base font-semibold text-ink">
            Did not sell
          </h2>
          <ul className={cardGridClassName(gridSize)}>
            {unsold.map((auction) => (
              <li key={auction.id} className={LISTING_TILE}>
                <WikiCard
                  size={cardContentSize(gridSize)}
                  gridDensity={gridSize}
                  card={toDisplayCardFromAuctionCard(auction.card)}
                  onSelect={() => onOpenDetails(auction)}
                />
                <EndedMeta
                  sold={false}
                  unsoldLabel="Starting price"
                  amount={auction.startingBid}
                  endedAt={auction.expiresAt}
                />
                <button
                  type="button"
                  onClick={() => onListAgain(auction)}
                  aria-label={`List ${auction.card.displayTitle} again`}
                  className="btn-ghost min-h-9 w-full py-0 text-sm"
                >
                  List again
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function BidsLoading() {
  return (
    <div className="panel flex h-48 items-center justify-center" aria-busy="true">
      <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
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
  onBrowse,
}: {
  onBrowse: () => void;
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
        icon={<Gavel className="h-9 w-9 text-ink-muted" aria-hidden />}
        title="No active bids"
        action={
          <button type="button" className="btn-primary" onClick={onBrowse}>
            Browse the market
          </button>
        }
      />
    );
  }
  return (
    <div className="space-y-5">
      {bids && bids.length > 0 ? (
        <ul className={cardGridClassName(gridSize)}>
          {bids.map((bid) => (
            <li key={bid.auctionId} className={LISTING_TILE}>
              <WikiCard
                card={myBidFace(bid)}
                size={cardContentSize(gridSize)}
                gridDensity={gridSize}
                onSelect={() => onOpenBid(bid)}
              />
              <div className="space-y-1.5 px-1 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <div className="min-w-0">
                    <p className="whitespace-nowrap text-[11px] text-ink-muted">Current bid</p>
                    <p className="mt-0.5 inline-flex items-center gap-1 text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                      <WikicoinIcon className="h-4 w-4" />
                      {formatNumber(bid.currentBid)}
                    </p>
                  </div>
                  <TileTimeLeft expiresAt={bid.expiresAt} now={now} />
                </div>
                {bid.winning ? (
                  // The current bid above is theirs: no need to say the number twice.
                  <p className="font-semibold text-green-700 dark:text-green-400">Top bidder</p>
                ) : (
                  <p className="flex flex-wrap items-center justify-between gap-x-2 text-ink-muted">
                    <span className="font-semibold text-red-600 dark:text-red-300">Outbid</span>
                    <span className="whitespace-nowrap">You: {formatNumber(bid.myBid ?? 0)}</span>
                  </p>
                )}
                {bid.myMaxBid ? (
                  <p className="text-ink-muted">
                    <AutomaticBid max={bid.myMaxBid} />
                  </p>
                ) : null}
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
  onBrowse,
}: {
  onBrowse: () => void;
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
        icon={<Trophy className="h-9 w-9 text-ink-muted" aria-hidden />}
        title="No auction wins yet"
        action={
          <button type="button" className="btn-primary" onClick={onBrowse}>
            Browse the market
          </button>
        }
      />
    );
  }
  return (
    <div className="space-y-5">
      {bids && bids.length > 0 ? (
        <ul className={cardGridClassName(gridSize)}>
          {bids.map((bid) => (
            <li key={bid.auctionId} className={LISTING_TILE}>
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
                endedAt={bid.expiresAt}
                byLine={
                  <>
                    Sold by{' '}
                    <span translate="no" className="text-ink-secondary">
                      {bid.seller.username}
                    </span>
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
  onBrowse,
}: {
  onBrowse: () => void;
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
        icon={<Timer className="h-9 w-9 text-ink-muted" aria-hidden />}
        title="No auction results yet"
        action={
          <button type="button" className="btn-primary" onClick={onBrowse}>
            Browse the market
          </button>
        }
      />
    );
  }
  return (
    <div className="space-y-5">
      {bids && bids.length > 0 ? (
        <ul className={cardGridClassName(gridSize)}>
          {bids.map((bid) => (
            <li key={bid.auctionId} className={LISTING_TILE}>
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
                endedAt={bid.expiresAt}
                byLine={
                  <>
                    Sold by{' '}
                    <span translate="no" className="text-ink-secondary">
                      {bid.seller.username}
                    </span>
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

/** The bid has its own - and + buttons: no small browser arrows beside them. */
const NO_SPINNER =
  '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';

/** How often an open lot is read again: closely while players bid on it, rarely otherwise. */
const BUSY_LOT_READ_MS = 2_000;
const QUIET_LOT_READ_MS = 15_000;
/** While new prices arrive by themselves, reading is only a safety net. */
const LIVE_LOT_READ_MS = 60_000;
/** A lot counts as busy for this long after its last bid. */
const BUSY_LOT_MS = 60_000;

const lotId = (lot: AuctionListing | MyBid) => ('auctionId' in lot ? lot.auctionId : lot.id);

/** A rival's bid just passed this player's. */
const lostLead = (
  shown: { highestBidderId?: string | null },
  lot: LotUpdate,
  me: string | undefined,
) => Boolean(me) && shown.highestBidderId === me && !lot.isHighestBidder;

/** The list with this lot's new price and clock; the same list when nothing moved. */
function followPrice(lots: AuctionListing[], lot: LotUpdate): AuctionListing[] {
  const shown = lots.find((entry) => entry.id === lot.id);
  if (!shown || lot.currentBid < shown.currentBid) return lots;
  const next = { ...lot, hasBid: Boolean(shown.hasBid) || lot.isHighestBidder };
  if (sameStanding(shown, next)) return lots;
  return lots.map((entry) => (entry === shown ? { ...shown, ...next } : entry));
}

function followMyBid(bids: MyBidsResult | null, lot: LotUpdate): MyBidsResult | null {
  const shown = bids?.active.find((bid) => bid.auctionId === lot.id);
  if (!bids || !shown || lot.currentBid < shown.currentBid) return bids;
  if (
    shown.currentBid === lot.currentBid &&
    shown.expiresAt === lot.expiresAt &&
    shown.highestBidderId === lot.highestBidderId &&
    (shown.myMaxBid ?? null) === lot.myMaxBid
  )
    return bids;
  const next: MyBid = {
    ...shown,
    currentBid: lot.currentBid,
    highestBidderId: lot.highestBidderId,
    expiresAt: lot.expiresAt,
    bidsCount: lot.bidsCount,
    myMaxBid: lot.myMaxBid,
    winning: lot.isHighestBidder,
    myBid: lot.isHighestBidder ? lot.currentBid : shown.myBid,
  };
  return { ...bids, active: bids.active.map((bid) => (bid === shown ? next : bid)) };
}

function sameStanding(shown: AuctionListing, lot: LotStanding): boolean {
  return (
    shown.status === lot.status &&
    shown.currentBid === lot.currentBid &&
    shown.highestBidderId === lot.highestBidderId &&
    shown.highestBidder?.username === lot.highestBidder?.username &&
    shown.expiresAt === lot.expiresAt &&
    shown.bidsCount === lot.bidsCount &&
    (shown.myMaxBid ?? null) === lot.myMaxBid
  );
}

function AuctionPage({
  auction,
  balance,
  onBack,
  onListAgain,
  onBid,
  onBalance,
  onCancel,
  onUpdate,
}: {
  auction: AuctionListing;
  balance: number | null;
  onBack: () => void;
  onListAgain: (auction: AuctionListing) => void;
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
  const [streaming] = useStreamingMode();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  /** A bid so high it may be a typing mistake, waiting for a yes. */
  const [askedBid, setAskedBid] = useState<number | null>(null);
  const { isPro, refresh: refreshPlayer } = usePlayer();
  /** Why the last bid was refused. */
  const [bidError, setBidError] = useState<string | null>(null);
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

  const shownRef = useRef(auction);
  shownRef.current = auction;
  /** Reads the lot every few seconds from now on: this player just bid. */
  const followClosely = useRef<() => void>(() => undefined);
  /** When a bid last landed, here or from a rival. */
  const lastMove = useRef(0);

  /** Moves when a bid is sent and when it is answered: a lot read before that is out of date. */
  const bidsSent = useRef(0);

  /** `onlyMaximum`: the top bidder changes their maximum and their bid stays where it is. */
  async function submit(onlyMaximum: boolean, sure = false) {
    const bid = onlyMaximum ? auction.currentBid : Number.parseInt(amount, 10);
    if (!onlyMaximum && (!Number.isInteger(bid) || bid < minimum)) {
      setBidError(`Your bid must be at least ${formatWikicoins(minimum)}.`);
      return;
    }
    const maxRaw = maxBid.trim();
    const max = maxRaw === '' ? undefined : Number.parseInt(maxRaw, 10);
    if (onlyMaximum ? !max || max < bid : max !== undefined && !(max >= bid)) {
      setBidError(`Your maximum bid must be at least ${formatWikicoins(bid)}.`);
      return;
    }
    const usualPrice = botCardValue(auction.card.rarity, auction.card.id);
    if (!onlyMaximum && !sure && isSurprisingBid(bid, minimum, usualPrice)) {
      setBidError(null);
      setAskedBid(bid);
      return;
    }
    setIsSubmitting(true);
    setBidError(null);
    bidsSent.current += 1;
    try {
      const result = await placeAuctionBid(auction.id, bid, max);
      onBalance(result.coinsRemaining);
      // Without the lot in the answer, build it from the bid. A defended bid leaves the rival
      // in the lead.
      const next: AuctionListing = {
        ...shownRef.current,
        ...(result.lot ?? {
          currentBid: result.leadingBid,
          expiresAt: result.expiresAt,
          highestBidderId: result.proxyDefended ? auction.highestBidderId : 'you',
          bidsCount: auction.bidsCount + (onlyMaximum ? 0 : result.proxyDefended ? 2 : 1),
          ...(onlyMaximum ? { myMaxBid: max !== undefined && max > bid ? max : null } : {}),
          isHighestBidder: !result.proxyDefended,
          hasBid: true,
        }),
      };
      // A rival's higher bid can get here before this answer does.
      onBid(
        next.currentBid < shownRef.current.currentBid
          ? { ...shownRef.current, hasBid: true }
          : next,
      );
      if (result.proxyDefended) {
        const text =
          'Another player’s automatic bid is higher, so they keep the lead. None of your WikiCoins were taken.';
        setBidError(text);
        notify(text);
      } else if (onlyMaximum) {
        setMaxBid('');
        notify('Maximum bid saved.', 'success');
      } else {
        // The lot itself now says who leads: no second message under the form.
        notify(
          `Bid of ${formatWikicoins(result.amount)} placed.${result.extended ? ' The auction was extended by one minute.' : ''}`,
          'success',
        );
      }
    } catch (cause) {
      // Refused because the lot moved on, or the answer never came back: the lot
      // and the balance as they are now say whether the bid counts.
      const moved =
        cause instanceof ApiError &&
        (cause.status === 0 || cause.status === 409 || cause.status === 410);
      let overtaken = false;
      if (moved) {
        void refreshPlayer();
        const standing =
          cause.body?.lot ??
          (await getLotStanding(auction.id).then(
            (answer) => answer.lot,
            () => undefined,
          ));
        const fresh = standing && { ...shownRef.current, ...standing };
        if (fresh) onUpdate(fresh);
        overtaken =
          cause.status === 409 &&
          fresh !== undefined &&
          !fresh.isHighestBidder &&
          fresh.currentBid > auction.currentBid;
        if (
          answerLost(cause) &&
          !onlyMaximum &&
          fresh?.isHighestBidder &&
          fresh.currentBid >= bid
        ) {
          const text = `Bid of ${formatWikicoins(fresh.currentBid)} placed.`;
          notify(text, 'success');
          return;
        }
      }
      const message =
        cause instanceof ApiError && cause.status === 402
          ? 'Not enough WikiCoins for that bid. Lower the amount or buy more WikiCoins.'
          : cause instanceof ApiError && cause.status === 410
            ? 'That auction just ended. Your WikiCoins were not moved.'
            : overtaken
              ? 'Someone bid just before you. Check the new price and bid again.'
              : errorMessage(cause, 'Could not place the bid.');
      setBidError(message);
      notify(message);
    } finally {
      bidsSent.current += 1;
      setIsSubmitting(false);
      followClosely.current();
    }
  }

  const hasBids = auction.currentBid > 0;
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(serverNow()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const isEnded = auction.status !== 'ACTIVE' || new Date(auction.expiresAt).getTime() <= now;
  const isClosed = isEnded;

  // Re-read the lot while it is open: a rival's bid, an anti-snipe extension
  // or the close then shows here without leaving the page.
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const refreshPlayerRef = useRef(refreshPlayer);
  refreshPlayerRef.current = refreshPlayer;
  // Overtaken by a rival: "you are the highest bidder" and the beaten maximum no longer hold.
  const leading = Boolean(auction.isHighestBidder);
  const wasLeading = useRef(leading);
  useEffect(() => {
    if (wasLeading.current && !leading) {
      setMaxBid('');
    }
    wasLeading.current = leading;
  }, [leading]);
  const readLot = useRef<() => void>(() => undefined);
  const [newestBids, setNewestBids] = useState<AuctionBidView[]>();
  // Every bid arrives here as it lands, rivals' included.
  const isLive = useLotStream(
    auction.status === 'ACTIVE' ? [auction.id] : [],
    true,
    ({ bids, ...lot }) => {
      const shown = shownRef.current;
      if (lot.status !== 'ACTIVE') return readLot.current();
      if (lot.currentBid < shown.currentBid || lot.bidsCount < shown.bidsCount) return;
      if (bids) setNewestBids(bids);
      if (shown.isHighestBidder && !lot.isHighestBidder)
        window.dispatchEvent(new Event(NOTICES_DUE_EVENT));
      const next = { ...lot, hasBid: Boolean(shown.hasBid) || lot.isHighestBidder };
      if (sameStanding(shown, next)) return;
      if (lot.currentBid !== shown.currentBid) {
        lastMove.current = Date.now();
        // The answer to this player's own bid brings the balance with it.
        const answerComing = bidsSent.current % 2 === 1;
        if ((shown.isHighestBidder || lot.isHighestBidder) && !answerComing)
          void refreshPlayerRef.current();
      }
      onUpdateRef.current({ ...shown, ...next });
    },
  );
  useEffect(() => {
    if (auction.status !== 'ACTIVE') return;
    let cancelled = false;
    let timer: number | undefined;
    const closesAt = new Date(auction.expiresAt).getTime();
    // Each read plans the next one, so a slow server is never asked twice at once.
    const plan = (failed = false) => {
      window.clearTimeout(timer);
      if (cancelled) return;
      const left = closesAt - serverNow();
      const quick =
        !failed &&
        (Date.now() - lastMove.current < BUSY_LOT_MS || (left < 60_000 && left > -10_000));
      timer = window.setTimeout(
        () => void poll(),
        isLive() ? LIVE_LOT_READ_MS : quick ? BUSY_LOT_READ_MS : QUIET_LOT_READ_MS,
      );
    };
    const poll = async () => {
      if (document.hidden) return plan();
      const sentBefore = bidsSent.current;
      let failed = false;
      try {
        // Past its close, the lot is settled here: nothing else may do it for hours.
        if (closesAt <= serverNow()) await settleAuctions(auction.id).catch(() => undefined);
        const { lot } = await getLotStanding(auction.id);
        if (cancelled || bidsSent.current !== sentBefore) return;
        const shown = shownRef.current;
        // The price only goes up: a lower one was read before what is on screen.
        if (sameStanding(shown, lot) || lot.currentBid < shown.currentBid) return;
        if (lot.currentBid !== shown.currentBid) lastMove.current = Date.now();
        // Once closed, the whole lot is read: the sale's fee is not part of the standing.
        const fresh =
          lot.status === 'ACTIVE'
            ? { ...shown, ...lot }
            : ((await listAuctions({ id: auction.id })).auctions.find(
                (entry) => entry.id === auction.id,
              ) ?? { ...shown, ...lot });
        if (cancelled || bidsSent.current !== sentBefore) return;
        const mine = shown.isHighestBidder || fresh.isHighestBidder || fresh.isSeller;
        // An automatic bid moved coins, or the sale just went through.
        if (mine && (fresh.currentBid !== shown.currentBid || fresh.status !== shown.status))
          void refreshPlayerRef.current();
        onUpdateRef.current(fresh);
      } catch {
        /* offline for a moment: the next read tries again */
        failed = true;
      } finally {
        plan(failed);
      }
    };
    plan();
    readLot.current = () => void poll();
    followClosely.current = () => {
      lastMove.current = Date.now();
      plan();
    };
    const resume = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener('visibilitychange', resume);
    // Right at the advertised close, look again: an extension may have moved it.
    const untilClose = closesAt - serverNow();
    const closeTimer =
      untilClose > 0 && untilClose < 15 * 60_000
        ? window.setTimeout(() => void poll(), untilClose + 1_500)
        : undefined;
    // My bids does not know who leads: a lot opened from there asks at once.
    const leaderUnknown = shownRef.current.highestBidderId && !shownRef.current.highestBidder;
    if (untilClose <= 0 || leaderUnknown) void poll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
      if (closeTimer !== undefined) window.clearTimeout(closeTimer);
    };
  }, [auction.id, auction.status, auction.expiresAt, isLive]);
  const parsedAmount = Number.parseInt(amount, 10);
  // The top bidder already paid their bid: a raise only costs the difference.
  const missing =
    balance === null ? 0 : minimum - (auction.isHighestBidder ? auction.currentBid : 0) - balance;
  const step = (delta: number) =>
    setAmount(
      String(Math.max(minimum, (Number.isFinite(parsedAmount) ? parsedAmount : minimum) + delta)),
    );

  // The tile that was pressed is gone: keyboard focus starts at the lot's top.
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Opened by its address: nothing was pressed, and the outline would only puzzle.
    if (navigator.userActivation?.hasBeenActive === false) return;
    backRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    // One narrow block in the middle of the page. On a tall screen it starts lower, with
    // room left under the bid history; the offset is fixed, so a new bid never moves the form.
    // The page hides its own title for `data-lot-page`: the lot has one.
    <div
      data-lot-page
      className="mx-auto max-w-3xl touch-pan-y space-y-4 [overscroll-behavior-y:contain] md:pt-[clamp(0px,calc(50dvh-21rem),5rem)] xl:pt-[clamp(0px,calc(50dvh-21rem),8rem)]"
    >
      <button
        ref={backRef}
        type="button"
        onClick={onBack}
        className="tap-area relative inline-flex items-center gap-2 text-sm text-ink-muted transition hover:text-ink-body"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Back to the market
      </button>

      {/* Sized so the card, the bid form and the first bids fit one laptop screen. */}
      <div className="grid gap-5 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] md:items-start">
        <div className="mx-auto w-full max-w-[12rem] md:max-w-[16rem]">
          <WikiCard
            card={toDisplayCardFromAuctionCard(auction.card)}
            size="lg"
            action={null}
            onSelect={() => setDetailsOpen(true)}
          />
        </div>

        <div className="min-w-0 space-y-3">
          <div>
            <h1 className="text-xl font-bold text-ink">{auction.card.displayTitle}</h1>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-muted">
              <p>
                {auction.isSeller ? (
                  'Your listing'
                ) : (
                  <>
                    Listed by{' '}
                    <Link
                      href={`/profile?userId=${encodeURIComponent(auction.seller.id)}`}
                      prefetch={false}
                      translate="no"
                      className="font-semibold text-emerald-700 hover:underline dark:text-emerald-300"
                    >
                      {auction.seller.username}
                    </Link>
                  </>
                )}
              </p>
              {!isClosed ? (
                <ShowToFriend
                  card={auction.card}
                  lotId={auction.id}
                  className="tap-area relative ml-auto inline-flex items-center gap-1 whitespace-nowrap font-medium text-ink-secondary hover:text-ink-body"
                />
              ) : null}
            </div>
          </div>

          <div className="panel space-y-2 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-ink-muted">
                {hasBids ? (isClosed ? 'Final price' : 'Current bid') : 'Starting bid'}
              </span>
              <span className="inline-flex items-center gap-1.5 text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                <WikicoinIcon className="h-5 w-5" />
                {formatNumber(hasBids ? auction.currentBid : auction.startingBid)}
              </span>
            </div>
            {!isClosed ? (
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="inline-flex items-center gap-2 text-ink-muted">
                  <Timer className="h-4 w-4" aria-hidden />
                  Time left
                </span>
                <span
                  className={cn(
                    'font-semibold tabular-nums',
                    lastMinute(auction.expiresAt, now)
                      ? 'text-lg text-amber-700 dark:text-amber-300'
                      : 'text-ink-body',
                  )}
                >
                  {timeLeft(auction.expiresAt, now)}
                </span>
              </div>
            ) : null}
            {!isClosed ? <BidStanding auction={auction} className="text-sm" /> : null}
            {!isClosed && auction.myMaxBid ? (
              <p className="text-sm text-ink-muted">
                <AutomaticBid max={auction.myMaxBid} />
              </p>
            ) : null}
          </div>

          {isClosed ? (
            <LotEnded auction={auction} onBack={onBack} onListAgain={onListAgain} />
          ) : auction.isSeller ? (
            <div className="panel space-y-3 p-4">
              {!hasBids ? (
                <button
                  type="button"
                  onClick={() => setConfirmingCancel(true)}
                  className="btn-ghost w-full"
                >
                  <X className="h-4 w-4" aria-hidden />
                  Cancel listing
                </button>
              ) : (
                <p className="text-center text-xs text-ink-muted">
                  Your listing has bids. You receive {SELLER_SHARE_PERCENT}% of the final price when
                  it ends.
                </p>
              )}
            </div>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submit(false);
              }}
              className="panel space-y-2.5 px-4 py-3"
            >
              <div className="flex items-center justify-between gap-3 text-sm text-ink-muted">
                <span>
                  Your balance:{' '}
                  <span className="font-semibold text-ink-body">
                    {balance === null ? '-' : formatNumber(balance)}
                  </span>{' '}
                  <span className="max-sm:sr-only">WikiCoins</span>
                </span>
                <span className="shrink-0">Minimum bid: {formatNumber(minimum)}</span>
              </div>
              {/* Nothing in the form can work without the coins, so buying some takes its place. */}
              {missing > 0 && !auction.isHighestBidder ? (
                <div className="flex items-center justify-between gap-3 max-sm:flex-col max-sm:items-stretch max-sm:[&_.btn-primary]:w-full">
                  <p className="text-sm font-medium text-amber-800 dark:text-amber-200">
                    You need {formatNumber(missing)} more WikiCoins to bid.
                  </p>
                  <NeedCoinsLink asButton />
                </div>
              ) : (
                <>
                  {missing > 0 ? (
                    <p className="text-sm font-medium text-amber-800 dark:text-amber-200">
                      You need {formatNumber(missing)} more WikiCoins to raise your bid.{' '}
                      <NeedCoinsLink />
                    </p>
                  ) : null}
                  {/* Phones: the button keeps the end of the line, unless the screen is very narrow. */}
                  <div className="flex flex-wrap items-stretch gap-2 max-sm:min-[360px]:grid max-sm:min-[360px]:grid-cols-[minmax(0,1fr)_auto]">
                    <div className="grid min-w-[10rem] flex-1 grid-cols-[44px_1fr_44px] overflow-hidden rounded-xl border border-surface-border bg-surface-sunken">
                      <button
                        type="button"
                        aria-label="Lower your bid"
                        onClick={() => step(-1)}
                        className="border-r border-surface-border text-xl text-ink-muted transition hover:bg-black/5 hover:text-ink dark:hover:bg-white/5"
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
                        className={cn(
                          'min-w-0 bg-transparent py-2 text-center text-lg font-semibold tabular-nums text-ink-body focus:outline-none',
                          NO_SPINNER,
                        )}
                      />
                      <button
                        type="button"
                        aria-label="Raise your bid"
                        onClick={() => step(1)}
                        className="border-l border-surface-border text-xl text-ink-muted transition hover:bg-black/5 hover:text-ink dark:hover:bg-white/5"
                      >
                        +
                      </button>
                    </div>
                    <button
                      type="submit"
                      disabled={isSubmitting || missing > 0}
                      className="btn-primary min-w-[8rem] px-6 max-sm:w-full"
                    >
                      {isSubmitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      ) : null}
                      {isSubmitting ? 'Placing bid…' : 'Place bid'}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <label htmlFor="bid-max" className="text-sm text-ink-muted max-sm:w-full">
                      Maximum bid
                      {auction.isHighestBidder ? null : (
                        <span className="text-xs"> (optional)</span>
                      )}
                    </label>
                    <input
                      id="bid-max"
                      type="number"
                      min={auction.isHighestBidder ? auction.currentBid : minimum}
                      step={1}
                      value={maxBid}
                      onChange={(event) => setMaxBid(event.target.value)}
                      onKeyDown={(event) => {
                        // Enter would press Place bid and raise the top bidder's own price.
                        if (event.key !== 'Enter' || !auction.isHighestBidder) return;
                        event.preventDefault();
                        if (!isSubmitting) void submit(true);
                      }}
                      placeholder={`At least ${formatNumber(auction.isHighestBidder ? auction.currentBid : minimum)}`}
                      aria-describedby="bid-max-hint"
                      className={cn(
                        'min-w-[7rem] flex-1 rounded-lg border border-surface-border bg-surface-sunken px-3 py-1.5 text-sm tabular-nums text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500',
                        NO_SPINNER,
                        // Dots instead of digits, for viewers of a stream.
                        streaming && '[-webkit-text-security:disc]',
                      )}
                    />
                    {auction.isHighestBidder ? (
                      <button
                        type="button"
                        onClick={() => void submit(true)}
                        disabled={isSubmitting}
                        className="btn-ghost px-5 max-sm:px-3"
                      >
                        Set maximum
                      </button>
                    ) : null}
                    <p id="bid-max-hint" className="w-full text-xs text-ink-muted">
                      Raises your bid automatically, up to this limit, when another player bids.
                    </p>
                  </div>
                </>
              )}

              {bidError ? (
                <p
                  role="alert"
                  className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-200"
                >
                  {bidError}
                </p>
              ) : null}
            </form>
          )}
        </div>
      </div>

      <AuctionBidHistory
        auctionId={auction.id}
        refreshKey={auction.currentBid}
        newest={newestBids}
      />

      {askedBid !== null ? (
        <ConfirmDialog
          title={`Bid ${formatWikicoins(askedBid)}?`}
          confirmLabel="Place bid"
          cancelLabel="Change it"
          onConfirm={() => {
            setAskedBid(null);
            void submit(false, true);
          }}
          onCancel={() => setAskedBid(null)}
        >
          The minimum is {formatNumber(minimum)}, and a bid can’t be taken back.
        </ConfirmDialog>
      ) : null}

      {confirmingCancel ? (
        <ConfirmDialog
          title="Cancel this listing?"
          confirmLabel="Cancel listing"
          cancelLabel="Keep it"
          danger
          onConfirm={() => {
            setConfirmingCancel(false);
            onCancel();
          }}
          onCancel={() => setConfirmingCancel(false)}
        />
      ) : null}

      {detailsOpen ? (
        <CardDetailsModal
          card={toDisplayCardFromAuctionCard(auction.card)}
          owner={listedCopy(auction)}
          isPro={isPro}
          notify={notify}
          onClose={() => setDetailsOpen(false)}
          onChanged={() => undefined}
        />
      ) : null}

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
  open,
  onToggle,
  stats,
  loading,
  error,
  onRetry,
}: {
  open: boolean;
  onToggle: () => void;
  stats: MarketStats | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  return (
    <section className="panel">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls="market-analytics-body"
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold text-ink-body transition hover:text-ink sm:px-5"
      >
        <span>Market activity · last 30 days</span>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-ink-muted transition-transform',
            open && 'rotate-180',
          )}
          aria-hidden
        />
      </button>
      {open ? (
        <div id="market-analytics-body" className="border-t border-surface-border p-4 sm:p-5">
          <MarketAnalyticsBody stats={stats} loading={loading} error={error} onRetry={onRetry} />
        </div>
      ) : null}
    </section>
  );
}

function MarketAnalyticsBody({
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="alert" className="text-sm text-red-600 dark:text-red-300">
          {error}
        </p>
        <button type="button" onClick={onRetry} className="btn-ghost min-h-9 px-3 text-xs">
          Retry market stats
        </button>
      </div>
    );
  }
  if (!stats && loading) {
    return (
      <div
        className="flex min-h-24 items-center justify-center gap-2 text-sm text-ink-muted"
        aria-busy="true"
      >
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        Loading 30-day market stats…
      </div>
    );
  }
  if (!stats?.detail) return null;

  const detail = stats.detail;
  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-muted">
        <span className="font-semibold tabular-nums text-ink">
          {formatNumber(detail.salesCount)}
        </span>{' '}
        completed {detail.salesCount === 1 ? 'sale' : 'sales'}
      </p>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs [&_:is(td,th):first-child]:pl-0 [&_:is(td,th):last-child]:pr-0 [&_:is(td,th)]:max-sm:px-2">
          <thead className="border-b border-surface-border text-[10px] uppercase tracking-wider text-ink-muted">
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
                      '-'
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-ink-muted">
                    {sold
                      ? `${formatNumber(bucket!.minSold)} – ${formatNumber(bucket!.maxSold)}`
                      : '-'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {detail.recentSales.length ? (
        <div>
          <h2 className="mb-2 text-sm font-semibold text-ink">Recent sales</h2>
          <ul className="grid border-t border-surface-border sm:grid-cols-2 sm:gap-x-8">
            {detail.recentSales.slice(0, 6).map((sale, index) => (
              <li
                key={`${sale.wikiTitle}-${sale.soldAt}-${index}`}
                className="flex min-w-0 items-center justify-between gap-3 border-b border-surface-border py-2.5 text-xs"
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
    </div>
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
        <button type="button" onClick={onRetry} className="btn-ghost min-h-9 px-3 text-xs">
          Retry price history
        </button>
      </div>
    );
  }
  if (!history || history.status === 'loading' || !history.history) {
    return (
      <p className="flex items-center gap-2 text-xs text-ink-muted">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        Loading 30-day sale history…
      </p>
    );
  }
  const data = history.history;
  if (data.points.length === 0) {
    return (
      <p className="text-xs text-ink-muted">
        No completed sales for this card in the last 30 days.
      </p>
    );
  }
  return (
    <div className="panel p-4">
      <h2 className="mb-3 text-sm font-semibold text-ink">Market data</h2>
      <MarketInsights history={data} wide />
    </div>
  );
}

/**
 * The view as its address asks (`?q=`, `?show=wished`, `?show=sets`).
 * Read in the browser, so the page is built once and answered from the network edge near the
 * player. Needs a <Suspense> above it, whose fallback is this view's own loading outline.
 */
export function MarketplaceFromAddress() {
  const address = useSearchParams();
  return (
    <MarketplaceView
      initialSearch={(address.get('q') ?? '').trim().slice(0, 512)}
      initialSort={askedSort(address.get('show')) ?? 'ending'}
    />
  );
}
