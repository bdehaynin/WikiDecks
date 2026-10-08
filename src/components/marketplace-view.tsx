'use client';

/**
 * components/marketplace-view.tsx
 * ---------------------------------------------------------------------------
 * The auction house: active listings, bidding, selling and market analytics.
 *
 * ## Data flow
 *
 * Everything is read fresh from the API on mount and after every mutation —
 * bids move coins, so a cached board could show a price that no longer wins.
 * Expired auctions are settled opportunistically on page load (`POST
 * /api/auctions/settle` with no id): settlement is permissionless and
 * idempotent, which keeps the board fresh without a cron job.
 *
 * ## PRO gating
 *
 * The summary strip is public. Anything derived from realised sales
 * (per-rarity averages, recent sales, per-card price history) renders only
 * for PRO members; FREE players see a teaser with an upgrade CTA — the same
 * pattern as the `/pro` page.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  ChartColumn,
  Coins,
  Crown,
  Gavel,
  HandCoins,
  Loader2,
  LogIn,
  Plus,
  Search,
  Store,
  Timer,
  TrendingUp,
  X,
} from 'lucide-react';

import {
  ApiError,
  cancelAuction,
  createAuction,
  errorMessage,
  getCollection,
  getMarketHistory,
  getMarketStats,
  listAuctions,
  placeAuctionBid,
  settleAuctions,
  type AuctionListing,
  type CollectionCard,
  type MarketStats,
  type PriceHistory,
} from '@/lib/api-client';
import type { DisplayCard } from '@/lib/card-types';
import { RARITY_CODES, RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { WikiCard } from './wiki-card';
import { useToast } from './toast-provider';

/** Re-render countdowns this often; bidding itself always re-fetches. */
const COUNTDOWN_TICK_MS = 20_000;
/** Milliseconds to wait after the last keystroke before querying. */
const SEARCH_DEBOUNCE_MS = 300;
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

function toDisplayCard(listing: AuctionListing): DisplayCard {
  return {
    ...listing.card,
    categories: [],
    pageUrl: `https://en.wikipedia.org/wiki/${listing.card.wikiTitle.replace(/ /g, '_')}`,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  };
}

export function MarketplaceView() {
  const { data: session, status } = useSession();
  const { coins, setCoins, isPro } = usePlayer();

  const [auctions, setAuctions] = useState<AuctionListing[]>([]);
  const [stats, setStats] = useState<MarketStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const [rarity, setRarity] = useState<RarityTier | null>(null);
  const [sort, setSort] = useState<'ending' | 'recent' | 'lowest' | 'highest'>('ending');
  const [mineOnly, setMineOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [bidTarget, setBidTarget] = useState<AuctionListing | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const isSignedIn = Boolean(session?.user);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      // Settle first so expired listings clear before the board renders.
      // A failure here is non-fatal: the listing query still works.
      try {
        await settleAuctions();
      } catch {
        /* offline or anonymous — the board below matters more */
      }
      const [board, market] = await Promise.all([
        listAuctions({ rarity, sort, mine: mineOnly, q: debouncedSearch, limit: 60 }),
        getMarketStats(isPro).catch((cause: unknown) => {
          // FREE players get a 403 on `detail=1`; the summary alone renders.
          if (cause instanceof ApiError && cause.status === 403) return getMarketStats(false);
          throw cause;
        }),
      ]);
      setAuctions(board.auctions);
      setStats(market);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not load the marketplace.'));
    } finally {
      setIsLoading(false);
    }
  }, [rarity, sort, mineOnly, debouncedSearch, isPro]);

  useEffect(() => {
    setIsLoading(true);
    void refresh();
  }, [refresh]);

  // Debounce the board search so typing does not fire a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), COUNTDOWN_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const listedCopyIds = useMemo(() => new Set(auctions.map((a) => a.userCardId)), [auctions]);
  const { notify } = useToast();

  const cancelListing = useCallback(
    async (auctionId: string) => {
      try {
        await cancelAuction(auctionId);
        notify('Listing cancelled.', 'success');
        await refresh();
      } catch (cause) {
        const message = errorMessage(cause, 'Could not cancel the listing.');
        setError(message);
        notify(message);
      }
    },
    [refresh, notify],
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
          <h2 className="text-lg font-semibold text-white">Sign in to enter the marketplace</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">
            Auctions, bidding and market history live on your account.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/login?callbackUrl=/marketplace" className="btn-primary">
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
      <MarketSummary stats={stats} />

      {/* ---------------------------------------------------------- Toolbar */}
      <div className="panel flex flex-wrap items-center gap-3 p-4">
        <div className="relative min-w-[12rem] flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search title or article text…"
            aria-label="Search auctions"
            className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <FilterChip onClick={() => setRarity(null)} active={rarity === null} label="All" />
          {RARITY_TIERS.map((tier) => (
            <FilterChip
              key={tier}
              onClick={() => setRarity(rarity === tier ? null : tier)}
              active={rarity === tier}
              label={RARITY_LABELS[tier]}
            />
          ))}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-slate-400">
            <input
              type="checkbox"
              checked={mineOnly}
              onChange={(event) => setMineOnly(event.target.checked)}
              className="h-4 w-4 rounded border-surface-border bg-surface-sunken text-blue-500"
            />
            My listings
          </label>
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
          <button type="button" onClick={() => setShowCreate(true)} className="btn-primary">
            <Plus className="h-4 w-4" aria-hidden />
            Sell a card
          </button>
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
              <WikiCard card={toDisplayCard(auction)} />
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
        <div className="panel flex flex-col items-center gap-3 px-6 py-16 text-center">
          <Gavel className="h-9 w-9 text-slate-600" aria-hidden />
          <h2 className="text-lg font-semibold text-white">No auctions right now</h2>
          <p className="max-w-md text-sm text-slate-400">
            {mineOnly
              ? 'You have no listings matching these filters. List a card to start your first auction.'
              : 'Be the first to list a card — every auction starts below.'}
          </p>
          <button type="button" onClick={() => setShowCreate(true)} className="btn-primary mt-1">
            <Plus className="h-4 w-4" aria-hidden />
            Sell a card
          </button>
        </div>
      )}

      <MarketAnalytics stats={stats} isPro={isPro} />

      {bidTarget ? (
        <BidModal
          auction={bidTarget}
          balance={coins}
          isPro={isPro}
          onClose={() => setBidTarget(null)}
          onBid={(next) => {
            setBidTarget(next);
            void refresh();
          }}
          onBalance={setCoins}
        />
      ) : null}

      {showCreate ? (
        <CreateListingModal
          listedCopyIds={listedCopyIds}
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

function FilterChip({
  onClick,
  active,
  label,
}: {
  onClick: () => void;
  active: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
        active
          ? 'bg-white/10 text-white ring-slate-400'
          : 'bg-surface-raised/60 text-slate-400 ring-surface-border hover:text-slate-200',
      )}
    >
      {label}
    </button>
  );
}

/** Compact rarity code chip (C, PC, R, SR, UR, L, L+) for auction rows. */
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
          <Coins className="h-4 w-4" aria-hidden />
          {formatNumber(hasBids ? auction.currentBid : auction.startingBid)}
        </span>
      </div>

      {auction.isHighestBidder ? (
        <p className="rounded-lg bg-emerald-500/10 px-2 py-1 text-center text-xs font-medium text-emerald-300 ring-1 ring-inset ring-emerald-500/30">
          You hold the highest bid
        </p>
      ) : auction.highestBidder ? (
        <p className="truncate text-center text-xs text-slate-500">
          Highest bidder: <span className="text-slate-300">{auction.highestBidder.username}</span>
        </p>
      ) : (
        <p className="text-center text-xs text-slate-500">
          Listed by <span className="text-slate-300">{auction.seller.username}</span>
        </p>
      )}

      <div className="flex gap-2">
        {auction.isSeller ? (
          !hasBids ? (
            <button type="button" onClick={onCancel} className="btn-ghost flex-1">
              <X className="h-4 w-4" aria-hidden />
              Cancel listing
            </button>
          ) : (
            <p className="flex-1 rounded-lg bg-surface-sunken px-3 py-2 text-center text-xs text-slate-500">
              Your listing — settles when the clock runs out
            </p>
          )
        ) : (
          <button type="button" onClick={onBid} className="btn-primary flex-1">
            <Gavel className="h-4 w-4" aria-hidden />
            {hasBids ? 'Bid' : 'Place opening bid'}
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Market summary + analytics
// ---------------------------------------------------------------------------

function MarketSummary({ stats }: { stats: MarketStats | null }) {
  if (!stats) return null;
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <SummaryTile label="Active listings" value={formatNumber(stats.summary.activeListings)} />
      <SummaryTile label="Ending within 24h" value={formatNumber(stats.summary.endingSoon)} />
      <SummaryTile
        label="Rarest floor"
        value={rarestFloor(stats) ?? '—'}
        hint={rarestFloorHint(stats)}
      />
      <SummaryTile
        label="Cheapest floor"
        value={cheapestFloor(stats) ?? '—'}
        hint={cheapestFloorHint(stats)}
      />
    </dl>
  );
}

function floorEntries(stats: MarketStats): Array<{ rarity: string; floor: number }> {
  return Object.entries(stats.summary.floorByRarity)
    .filter((entry): entry is [string, number] => typeof entry[1] === 'number')
    .map(([rarity, floor]) => ({ rarity, floor }));
}

function rarestFloor(stats: MarketStats): string | null {
  const entries = floorEntries(stats);
  if (entries.length === 0) return null;
  const top = entries[entries.length - 1];
  return top ? `${formatNumber(top.floor)} coins` : null;
}

function rarestFloorHint(stats: MarketStats): string | undefined {
  const entries = floorEntries(stats);
  const top = entries[entries.length - 1];
  return top ? (RARITY_LABELS[top.rarity as RarityTier] ?? top.rarity) : undefined;
}

function cheapestFloor(stats: MarketStats): string | null {
  const entries = floorEntries(stats);
  if (entries.length === 0) return null;
  const min = Math.min(...entries.map((entry) => entry.floor));
  return `${formatNumber(min)} coins`;
}

function cheapestFloorHint(stats: MarketStats): string | undefined {
  const entries = floorEntries(stats);
  const min = Math.min(...entries.map((entry) => entry.floor));
  const match = entries.find((entry) => entry.floor === min);
  return match ? (RARITY_LABELS[match.rarity as RarityTier] ?? match.rarity) : undefined;
}

function SummaryTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="panel p-3">
      <dt className="text-[11px] uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-white">{value}</dd>
      {hint ? <dd className="text-[11px] text-slate-500">{hint}</dd> : null}
    </div>
  );
}

function MarketAnalytics({ stats, isPro }: { stats: MarketStats | null; isPro: boolean }) {
  return (
    <section className="panel space-y-4 p-4" aria-label="Market analytics">
      <div className="flex items-center gap-2">
        <TrendingUp className="h-4 w-4 text-blue-400" aria-hidden />
        <h2 className="text-sm font-semibold text-white">Market analytics</h2>
        {!isPro ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300 ring-1 ring-inset ring-amber-400/30">
            <Crown className="h-3 w-3" aria-hidden />
            Pro
          </span>
        ) : null}
      </div>

      {stats?.detail ? (
        <div className="space-y-4">
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {RARITY_TIERS.map((tier) => {
              const bucket = stats.detail?.byRarity[tier];
              return (
                <li
                  key={tier}
                  className="rounded-lg bg-surface-sunken p-2.5 ring-1 ring-surface-border"
                >
                  <p className="text-[11px] font-medium text-slate-300">{RARITY_LABELS[tier]}</p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-white">
                    {bucket && bucket.count > 0 ? `${formatNumber(bucket.avgSold)} avg` : '—'}
                  </p>
                  <p className="text-[11px] tabular-nums text-slate-500">
                    {bucket && bucket.count > 0
                      ? `${bucket.count} sold · ${formatNumber(bucket.minSold)}–${formatNumber(bucket.maxSold)}`
                      : 'no sales in 30d'}
                  </p>
                </li>
              );
            })}
          </ul>

          {stats.detail.recentSales.length > 0 ? (
            <div>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-slate-500">
                Recent sales
              </h3>
              <ul className="divide-y divide-surface-border rounded-lg bg-surface-sunken ring-1 ring-surface-border">
                {stats.detail.recentSales.slice(0, 8).map((sale) => (
                  <li
                    key={`${sale.wikiTitle}-${sale.soldAt}`}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                  >
                    <span className="truncate text-slate-200">{sale.title}</span>
                    <span className="inline-flex shrink-0 items-center gap-1 font-mono tabular-nums text-amber-300">
                      <Coins className="h-3.5 w-3.5" aria-hidden />
                      {formatNumber(sale.price)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-sm text-slate-500">
              No completed sales in the last {stats.detail.windowDays} days yet — be the first to
              close an auction.
            </p>
          )}
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-lg bg-surface-sunken p-4 ring-1 ring-surface-border">
          <div aria-hidden className="select-none space-y-2 opacity-40 blur-[3px]">
            <div className="flex gap-2">
              {[70, 45, 90, 60, 80, 35].map((width, index) => (
                <div
                  key={index}
                  className="h-10 flex-1 rounded bg-surface-raised"
                  style={{ width }}
                />
              ))}
            </div>
            <div className="h-3 w-2/3 rounded bg-surface-raised" />
            <div className="h-3 w-1/2 rounded bg-surface-raised" />
          </div>
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-t from-surface-sunken via-surface-sunken/70 to-transparent p-4 text-center">
            <p className="text-sm font-medium text-slate-200">
              30-day price history, per-rarity averages and recent sales
            </p>
            <p className="max-w-md text-xs text-slate-400">
              Detailed market history is a WikiDecks PRO perk — upgrade to see what cards actually
              sell for before you bid.
            </p>
            <Link href="/pro" className="btn-primary mt-1">
              <Crown className="h-4 w-4" aria-hidden />
              Upgrade to PRO
            </Link>
          </div>
        </div>
      )}
    </section>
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
  const minimum = auction.currentBid > 0 ? auction.currentBid + 1 : auction.startingBid;
  const [amount, setAmount] = useState(String(minimum));
  const [isSubmitting, setIsSubmitting] = useState(false);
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

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const bid = Number.parseInt(amount, 10);
    if (!Number.isInteger(bid) || bid < minimum) {
      setFeedback({
        kind: 'error',
        text: `Your bid must be at least ${formatNumber(minimum)} coins.`,
      });
      return;
    }
    setIsSubmitting(true);
    setFeedback(null);
    try {
      const result = await placeAuctionBid(auction.id, bid);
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
      setFeedback({
        kind: 'success',
        text: `Bid of ${formatNumber(result.amount)} coins placed — you are the highest bidder. Coins are held in escrow until someone outbids you.`,
      });
      notify(`Bid of ${formatNumber(result.amount)} coins placed.`, 'success');
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.status === 402
          ? 'Not enough coins for that bid. Lower the amount or buy more coins.'
          : cause instanceof ApiError && cause.status === 410
            ? 'That auction just ended. Your coins were not moved.'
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
          <Coins className="h-4 w-4" aria-hidden />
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
            Balance: {balance === null ? '—' : `${formatNumber(balance)} coins`} · bids are held in
            escrow and refunded automatically when you are outbid.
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
            <HandCoins className="h-4 w-4" aria-hidden />
          )}
          {isSubmitting ? 'Placing bid…' : `Bid ${amount || minimum} coins`}
        </button>
      </form>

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
        No recorded sales for this card yet — your bid would set the market.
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
  onClose,
  onCreated,
}: {
  listedCopyIds: Set<string>;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [cards, setCards] = useState<CollectionCard[] | null>(null);
  const [isLoadingCards, setIsLoadingCards] = useState(true);
  const [selectedId, setSelectedId] = useState('');
  const [startingBid, setStartingBid] = useState('50');
  const [durationHours, setDurationHours] = useState<number>(72);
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

  const listable = (cards ?? []).filter((card) => !listedCopyIds.has(card.userCardId));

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
    setIsSubmitting(true);
    setFeedback(null);
    try {
      await createAuction({ userCardId: selectedId, startingBid: bid, durationHours });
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
    <ModalShell title="Sell a card" onClose={onClose}>
      {isLoadingCards ? (
        <p className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Loading your collection…
        </p>
      ) : listable.length === 0 ? (
        <div className="space-y-3 py-4 text-center">
          <p className="text-sm text-slate-300">Nothing available to list.</p>
          <p className="text-xs text-slate-500">
            Every card you own is already on the block — or your collection is empty.{' '}
            <Link href="/pack" className="text-blue-400 hover:text-blue-300">
              Open a pack
            </Link>{' '}
            to get more cards.
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label
              htmlFor="listing-card"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
            >
              Card ({listable.length} available)
            </label>
            <select
              id="listing-card"
              value={selectedId}
              onChange={(event) => setSelectedId(event.target.value)}
              className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              {listable.map((card) => (
                <option key={card.userCardId} value={card.userCardId}>
                  {card.displayTitle} · {card.rarityLabel} · {card.atk}/{card.def}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="listing-bid"
                className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
              >
                Starting bid
              </label>
              <input
                id="listing-bid"
                type="number"
                min={1}
                step={1}
                value={startingBid}
                onChange={(event) => setStartingBid(event.target.value)}
                className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 font-mono tabular-nums text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div>
              <label
                htmlFor="listing-duration"
                className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
              >
                Duration
              </label>
              <select
                id="listing-duration"
                value={durationHours}
                onChange={(event) => setDurationHours(Number.parseInt(event.target.value, 10))}
                className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                {DURATION_OPTIONS.map((hours) => (
                  <option key={hours} value={hours}>
                    {hours >= 24 ? `${hours / 24} day${hours > 24 ? 's' : ''}` : `${hours}h`}
                  </option>
                ))}
              </select>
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

          <button type="submit" disabled={isSubmitting} className="btn-primary w-full">
            {isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Gavel className="h-4 w-4" aria-hidden />
            )}
            {isSubmitting ? 'Listing…' : 'Start auction'}
          </button>
        </form>
      )}
    </ModalShell>
  );
}

// ---------------------------------------------------------------------------
// Modal shell
// ---------------------------------------------------------------------------

function ModalShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="panel max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="truncate text-base font-semibold text-white">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-surface-raised hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
