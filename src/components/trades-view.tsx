'use client';

/**
 * components/trades-view.tsx
 * ---------------------------------------------------------------------------
 * The trade hub: incoming requests, sent offers and settled history, plus a
 * "new trade" flow (player picker → two-tab offer editor, pre-filled when
 * countering).
 *
 * Every trade shows both sides - "You give" vs "You receive" - with the same
 * card faces and the same details window as the rest of the site. Mutations
 * re-fetch the buckets: a trade answered elsewhere must never linger as
 * answerable.
 */

import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useSearchParams } from 'next/navigation';
import {
  ArrowLeftRight,
  Check,
  Gift,
  Heart,
  Inbox,
  Loader2,
  LogIn,
  MessageCircle,
  Plus,
  SendHorizontal,
  Sparkles,
  X,
} from 'lucide-react';

import {
  ApiError,
  errorMessage,
  listTradeHistory,
  listTrades,
  respondTrade,
  toDisplayCardFromTrade,
  type TradeBuckets,
  type TradeOutcome,
  type TradeView,
} from '@/lib/api-client';
import { keepAnswer, lastAnswer } from '@/lib/last-answer';
import { botCardValue } from '@/lib/bots';
import { formatCount, formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/friends-feed';
import {
  giftDirection,
  groupCopies,
  sentOfferNotice,
  tradeBalance,
  tradeOutcome,
  tradeSideTitles,
  type TradeTone,
} from '@/lib/trades';

import { CardDetailsModal } from './cards/card-details-modal';
import { ConfirmDialog } from './confirm-dialog';
import { TradeProposalModal, type CounterPrefill } from './trade-proposal-modal';
import { PlayerPickerModal } from './player-picker-modal';
import { NOTICE_OPENED_EVENT, TRADE_NEWS_EVENT } from '@/lib/notice-opened-event';
import { useToast } from './toast-provider';
import { WikicoinIcon } from './wikicoin-icon';
import { EmptyState } from './empty-state';
import { ModalShell } from './modal-shell';
import { LoadError } from './load-error';
import { SECTION_TABS, sectionTab } from './section-tabs';
import { useKeptPlace } from './use-kept-place';
import { usePlayer } from './player-provider';
import { WikiCard } from './wiki-card';
import type { RarityTier } from '@/lib/scoring';

/** Offers drawn at a time: a popular player can have over a hundred waiting. */
const TRADES_PAGE = 20;

type Tab = 'incoming' | 'outgoing' | 'history';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'incoming', label: 'Received' },
  { id: 'outgoing', label: 'Sent' },
  { id: 'history', label: 'History' },
];

/** The first tab with something in it. */
function firstTab({ incoming, outgoing, history }: TradeBuckets): Tab {
  if (incoming.length > 0) return 'incoming';
  if (outgoing.length > 0) return 'outgoing';
  return history.length > 0 ? 'history' : 'incoming';
}

export function TradesView() {
  const { data: session, status } = useSession();

  // The open tab and how far it was unfolded come back with Back.
  const { kept, keep } = useKeptPlace<{ tab: Tab; shown: number }>('trades');
  // The trades as last seen, while they are read again.
  const playerId = session?.user?.id;
  const [seen] = useState(() => lastAnswer<TradeBuckets>('trades', playerId));
  const [loaded, setLoaded] = useState(seen !== null);
  const [buckets, setBuckets] = useState<TradeBuckets>(
    seen ?? { incoming: [], outgoing: [], history: [], historyHasMore: false },
  );
  useEffect(() => {
    if (loaded) keepAnswer('trades', playerId, buckets);
  }, [loaded, buckets, playerId]);
  const [shownCount, setShownCount] = useState(kept?.shown ?? TRADES_PAGE);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [isLoading, setIsLoading] = useState(!seen);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(kept?.tab ?? (seen ? firstTab(seen) : 'incoming'));
  const [proposeTarget, setProposeTarget] = useState<{ id: string; username: string } | null>(null);
  const [counterTarget, setCounterTarget] = useState<TradeView | null>(null);
  const [showLookup, setShowLookup] = useState(false);
  const { notify } = useToast();
  const { refresh: refreshPlayer } = usePlayer();

  // Shared by new offers and counters: an instant answer lands the trade in
  // History (and may move coins), a pending one in Sent.
  function afterSending(outcome: TradeOutcome, username: string, isCounter: boolean) {
    const notice = sentOfferNotice(outcome, username, isCounter);
    notify(notice.message, notice.kind);
    if (outcome === 'ACCEPTED') void refreshPlayer();
    pickedFirstTab.current = true;
    setTab(outcome === 'PENDING' ? 'outgoing' : 'history');
    setIsLoading(true);
    void refresh();
  }

  // The cards an accepted trade brought, in a window: they would otherwise land
  // in the collection unseen while the offer leaves the list.
  const [arrived, setArrived] = useState<{ trade: TradeView; cancelled: string | null } | null>(
    null,
  );
  function showAccepted(trade: TradeView, cancelled: string | null) {
    if (trade.offeredCards.some((slot) => slot.side === 'SENDER')) setArrived({ trade, cancelled });
    else notify(['Trade completed.', cancelled].filter(Boolean).join(' '), 'success');
  }

  // The first load opens the first tab with something in it, so a player
  // with only sent offers does not land on an empty Received list.
  const pickedFirstTab = useRef(kept !== null);

  const refresh = useCallback(async () => {
    try {
      const next = await listTrades();
      // Older trades the player asked for stay on screen.
      setBuckets((current) => {
        const known = new Set(next.history.map((trade) => trade.id));
        const older = current.history.filter((trade) => !known.has(trade.id));
        const joined = older.length > 0 && older.length < current.history.length;
        return joined
          ? {
              ...next,
              history: [...next.history, ...older],
              historyHasMore: current.historyHasMore,
            }
          : next;
      });
      setLoaded(true);
      setError(null);
      if (!pickedFirstTab.current) {
        pickedFirstTab.current = true;
        setTab(firstTab(next));
      }
    } catch (cause) {
      setError(errorMessage(cause, 'Could not load trades.'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const again = () => void refresh();
    window.addEventListener(NOTICE_OPENED_EVENT, again);
    window.addEventListener(TRADE_NEWS_EVENT, again);
    return () => {
      window.removeEventListener(NOTICE_OPENED_EVENT, again);
      window.removeEventListener(TRADE_NEWS_EVENT, again);
    };
  }, [refresh]);

  // A notice about an answered offer opens the history. The address is cleared once read, so the
  // same link works again.
  const askedHistory = useSearchParams()?.get('tab') === 'history';
  useEffect(() => {
    if (!askedHistory) return;
    pickedFirstTab.current = true;
    setTab('history');
    window.history.replaceState(window.history.state, '', '/trades');
  }, [askedHistory]);

  // Thirty finished trades take a slow phone most of a second to draw: the tab answers first.
  const listTab = useDeferredValue(tab);
  const shownTab = useRef(tab);
  useEffect(() => {
    if (shownTab.current === tab) return;
    shownTab.current = tab;
    setShownCount(TRADES_PAGE);
  }, [tab]);
  useEffect(() => keep({ tab, shown: shownCount }), [keep, tab, shownCount]);

  async function showMore() {
    if (shownCount < buckets[tab].length) {
      setShownCount((count) => count + TRADES_PAGE);
      return;
    }
    setLoadingHistory(true);
    try {
      const page = await listTradeHistory(buckets.history.length);
      setBuckets((current) => ({
        ...current,
        history: [
          ...new Map([...current.history, ...page.history].map((row) => [row.id, row])).values(),
        ],
        historyHasMore: page.historyHasMore,
      }));
      setShownCount((count) => count + TRADES_PAGE);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load older trades.'));
    } finally {
      setLoadingHistory(false);
    }
  }

  if (status === 'loading') {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!session?.user) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <ArrowLeftRight className="h-10 w-10 text-ink-muted" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to trade cards</h2>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/login?callbackUrl=/trades" className="btn-primary">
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

  const visible = buckets[listTab].slice(0, shownCount);
  const hasMore =
    buckets[listTab].length > visible.length || (listTab === 'history' && buckets.historyHasMore);

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 sm:justify-between">
        <div className={cn(SECTION_TABS, 'min-w-0')}>
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => {
                pickedFirstTab.current = true;
                setTab(entry.id);
              }}
              aria-pressed={tab === entry.id}
              className={cn(
                sectionTab(tab === entry.id),
                'inline-flex items-center justify-center gap-1.5',
              )}
            >
              {entry.id === 'incoming' ? (
                <Inbox className="hidden h-4 w-4 sm:block" aria-hidden />
              ) : entry.id === 'outgoing' ? (
                <SendHorizontal className="hidden h-4 w-4 sm:block" aria-hidden />
              ) : (
                <Check className="hidden h-4 w-4 sm:block" aria-hidden />
              )}
              {entry.label}
              {/* What is open is worth a number; the past is not. */}
              {entry.id !== 'history' && buckets[entry.id].length > 0 ? (
                <span className="font-mono text-xs tabular-nums">{buckets[entry.id].length}</span>
              ) : null}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setShowLookup(true)}
          aria-label="New trade"
          className="btn-primary shrink-0 gap-1.5 whitespace-nowrap max-sm:px-3"
        >
          <Plus className="h-4 w-4" aria-hidden />
          New<span className="max-sm:hidden">trade</span>
        </button>
      </div>

      {error && loaded ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}

      {/* The list follows the tab a moment later: "No incoming requests" must not flash meanwhile. */}
      {isLoading || (listTab !== tab && visible.length === 0) ? (
        <div className="panel flex h-48 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
          <span className="sr-only">Loading trades</span>
        </div>
      ) : error && !loaded ? (
        <LoadError message={error} onRetry={refresh} />
      ) : visible.length > 0 ? (
        <ul className="space-y-4">
          {visible.map((trade) => (
            <li key={trade.id}>
              <TradeCard
                trade={trade}
                selfId={session.user.id}
                onChanged={refresh}
                onAccepted={showAccepted}
                onCounter={setCounterTarget}
              />
            </li>
          ))}
          {hasMore ? (
            <li className="flex justify-center">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => void showMore()}
                disabled={loadingHistory}
              >
                Load more
              </button>
            </li>
          ) : null}
        </ul>
      ) : (
        <EmptyState
          icon={<ArrowLeftRight className="h-9 w-9 text-ink-muted" aria-hidden />}
          title={
            listTab === 'incoming'
              ? 'No incoming requests'
              : listTab === 'outgoing'
                ? 'No sent offers'
                : 'No trade history yet'
          }
        />
      )}

      {showLookup ? (
        <PlayerPickerModal
          onClose={() => setShowLookup(false)}
          onPick={(player) => {
            setShowLookup(false);
            setProposeTarget(player);
          }}
        />
      ) : null}

      {proposeTarget ? (
        <TradeProposalModal
          receiverId={proposeTarget.id}
          receiverUsername={proposeTarget.username}
          onClose={() => {
            setProposeTarget(null);
            // An offer whose answer was lost may have been sent all the same.
            void refresh();
          }}
          onCreated={(outcome) => {
            const username = proposeTarget.username;
            setProposeTarget(null);
            afterSending(outcome, username, false);
          }}
        />
      ) : null}

      {arrived ? (
        <ModalShell title="Trade completed" onClose={() => setArrived(null)}>
          <SideColumn
            title={`From ${arrived.trade.sender.username}`}
            slots={arrived.trade.offeredCards.filter((slot) => slot.side === 'SENDER')}
            coins={arrived.trade.senderCoins}
            incoming
            roomy
          />
          {arrived.cancelled ? (
            <p className="mt-3 text-sm text-ink-muted">{arrived.cancelled}</p>
          ) : null}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Link href="/collection" className="btn-ghost">
              Go to collection
            </Link>
            <button type="button" onClick={() => setArrived(null)} className="btn-primary">
              Done
            </button>
          </div>
        </ModalShell>
      ) : null}

      {counterTarget ? (
        <TradeProposalModal
          receiverId={counterTarget.sender.id}
          receiverUsername={counterTarget.sender.username}
          onClose={() => {
            setCounterTarget(null);
            // The offer may have been settled or cancelled meanwhile.
            void refresh();
          }}
          onCreated={(outcome) => {
            const username = counterTarget.sender.username;
            setCounterTarget(null);
            afterSending(outcome, username, true);
          }}
          counter={counterPrefill(counterTarget)}
        />
      ) : null}
    </div>
  );
}

/**
 * Pre-fill the editor with swapped roles: what I was asked to give becomes
 * my offer, what they offered becomes my request - coins included.
 */
function counterPrefill(trade: TradeView): CounterPrefill {
  const myCardIds = trade.offeredCards
    .filter((slot) => slot.side === 'RECEIVER')
    .map((slot) => slot.userCardId);
  const theirCardIds = trade.offeredCards
    .filter((slot) => slot.side === 'SENDER')
    .map((slot) => slot.userCardId);
  return {
    tradeId: trade.id,
    myCardIds,
    theirCardIds,
    myCoins: trade.receiverCoins,
    theirCoins: trade.senderCoins,
  };
}

// ---------------------------------------------------------------------------
// One trade proposal
// ---------------------------------------------------------------------------

function TradeCard({
  trade,
  selfId,
  onChanged,
  onAccepted,
  onCounter,
}: {
  trade: TradeView;
  selfId: string;
  onChanged: () => void;
  /** The swap went through: `cancelled` names the offers and auctions it closed. */
  onAccepted: (trade: TradeView, cancelled: string | null) => void;
  onCounter: (trade: TradeView) => void;
}) {
  const [isWorking, setIsWorking] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [previewCard, setPreviewCard] = useState<TradeView['offeredCards'][number] | null>(null);
  const [confirmAccept, setConfirmAccept] = useState(false);
  const [confirmReject, setConfirmReject] = useState(false);
  // A settled trade starts folded to one line: the history stays a list.
  const [unfolded, setUnfolded] = useState(false);
  const { notify } = useToast();
  const { refresh: refreshPlayer, isPro } = usePlayer();

  const isSender = trade.sender.id === selfId;
  const give = trade.offeredCards.filter((slot) =>
    isSender ? slot.side === 'SENDER' : slot.side === 'RECEIVER',
  );
  const receive = trade.offeredCards.filter((slot) =>
    isSender ? slot.side === 'RECEIVER' : slot.side === 'SENDER',
  );
  // Coin stakes from my side's perspective.
  const giveCoins = isSender ? trade.senderCoins : trade.receiverCoins;
  const receiveCoins = isSender ? trade.receiverCoins : trade.senderCoins;

  const pending = trade.status === 'PENDING';
  const outcome = tradeOutcome(trade.status, trade.receiverNote);
  const other = isSender ? trade.receiver.username : trade.sender.username;
  const otherId = isSender ? trade.receiver.id : trade.sender.id;
  const gift = giftDirection(
    { cards: give.length, coins: giveCoins },
    { cards: receive.length, coins: receiveCoins },
  );
  const titles = tradeSideTitles(trade.status);
  // One card (or only coins) on each side fits side by side, on a phone too.
  const oneForOne = groupCopies(give).length <= 1 && groupCopies(receive).length <= 1;
  const sentAt = new Date(trade.createdAt);
  const resolvedAt = trade.resolvedAt ? new Date(trade.resolvedAt) : null;

  async function act(action: 'ACCEPT' | 'REJECT' | 'CANCEL') {
    setIsWorking(true);
    setFeedback(null);
    try {
      const result = await respondTrade(trade.id, action);
      if (action === 'ACCEPT') {
        void refreshPlayer();
        // Shown by the page, not on this card: the refresh below moves the
        // trade out of the Received list, and a message here with it.
        onAccepted(trade, cancelledNote(result.invalidatedTrades, result.invalidatedAuctions));
      }
      onChanged();
    } catch (cause) {
      const message = errorMessage(cause, 'Could not update this trade. Refresh and try again.');
      setFeedback(message);
      notify(message);
      // Settled, cancelled or gone in the meantime: show the list as it is now.
      // The same goes for a lost answer: the trade may have gone through.
      if (cause instanceof ApiError && [0, 404, 409, 410].includes(cause.status)) {
        onChanged();
        void refreshPlayer();
      }
    } finally {
      setIsWorking(false);
    }
  }

  if (!pending && !unfolded) {
    return (
      <SettledTradeRow
        other={other}
        otherId={otherId}
        gift={outcome.tone === 'done' ? gift : null}
        give={sideSummary(give, giveCoins)}
        receive={sideSummary(receive, receiveCoins)}
        note={trade.senderNote}
        label={outcome.label}
        tone={outcome.tone}
        reason={outcome.reason}
        at={trade.resolvedAt ?? trade.createdAt}
        onOpen={() => setUnfolded(true)}
      />
    );
  }

  return (
    <article className="panel space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]">
          {outcome.tone === 'done' ? 'Trade with' : isSender ? 'Offer to' : 'Request from'}{' '}
          <Link
            prefetch={false}
            href={`/profile?userId=${otherId}`}
            className="text-blue-700 hover:underline dark:text-blue-300"
          >
            {other}
          </Link>
        </h2>
        {pending ? null : <StatusPill label={outcome.label} tone={outcome.tone} />}
        {/* Only while it waits: a finished trade loses the cards recycled since. */}
        {gift && pending ? (
          <span
            title={gift === 'to-you' ? 'Nothing asked in return' : 'Nothing asked from them'}
            className="inline-flex items-center gap-1 rounded-full bg-pink-500/10 px-2 py-0.5 text-[11px] font-semibold text-pink-700 ring-1 ring-inset ring-pink-500/30 dark:text-pink-300"
          >
            <Gift className="h-3 w-3" aria-hidden />
            Gift
          </span>
        ) : null}
        <span className="ml-auto text-[11px] tabular-nums text-ink-muted">
          {resolvedAt && !pending ? (
            <time
              dateTime={trade.resolvedAt ?? undefined}
              title={resolvedAt.toLocaleString('en-US', {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            >
              {timeAgo(resolvedAt)}
            </time>
          ) : (
            <>
              <time
                dateTime={trade.createdAt}
                title={sentAt.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}
              >
                Sent {timeAgo(sentAt)}
              </time>
            </>
          )}
        </span>
        {pending ? null : (
          <button
            type="button"
            onClick={() => setUnfolded(false)}
            aria-label={`Hide the trade with ${other}`}
            className="btn-ghost shrink-0 !px-2.5 !py-1 text-xs"
          >
            Hide
          </button>
        )}
      </div>

      {outcome.reason ? <p className="text-xs text-ink-muted">{outcome.reason}</p> : null}

      {trade.senderNote ? (
        <p className="rounded-lg bg-surface-sunken px-3 py-2 text-xs italic text-ink-muted ring-1 ring-surface-border">
          “{trade.senderNote}”
        </p>
      ) : null}

      <div
        className={cn(
          'grid gap-3 lg:gap-4',
          // One card for one card: on a wide screen the two sit close, either side of the arrow.
          oneForOne
            ? 'grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:grid-cols-[10rem_auto_10rem] sm:justify-center sm:gap-6 lg:gap-8'
            : 'grid-cols-1 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]',
        )}
      >
        <SideColumn
          title={titles.give}
          slots={give}
          coins={giveCoins}
          incoming={false}
          single={oneForOne}
          onCardClick={setPreviewCard}
        />
        <div
          className={cn('flex items-center gap-3 lg:flex-col', oneForOne && 'flex-col')}
          aria-hidden
        >
          <span
            className={cn(
              'flex-1 bg-surface-border lg:h-auto lg:w-px',
              oneForOne ? 'w-px' : 'h-px',
            )}
          />
          <ArrowLeftRight
            className={cn('h-4 w-4 text-ink-muted lg:rotate-0', !oneForOne && 'rotate-90')}
          />
          <span
            className={cn(
              'flex-1 bg-surface-border lg:h-auto lg:w-px',
              oneForOne ? 'w-px' : 'h-px',
            )}
          />
        </div>
        <SideColumn
          title={titles.receive}
          slots={receive}
          coins={receiveCoins}
          incoming
          single={oneForOne}
          onCardClick={setPreviewCard}
        />
      </div>

      {pending && !gift ? (
        <ValueCheck
          give={give}
          giveCoins={giveCoins}
          receive={receive}
          receiveCoins={receiveCoins}
        />
      ) : null}

      {feedback ? (
        <p
          role="status"
          className="rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs text-blue-700 dark:text-blue-200"
        >
          {feedback}
        </p>
      ) : null}

      {pending ? (
        <div className="flex flex-wrap gap-2">
          {!isSender ? (
            <>
              <button
                type="button"
                onClick={() => setConfirmAccept(true)}
                disabled={isWorking}
                className="btn-primary flex-1"
              >
                {isWorking ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Check className="h-4 w-4" aria-hidden />
                )}
                Accept
              </button>
              <button
                type="button"
                onClick={() => onCounter(trade)}
                disabled={isWorking}
                className="inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-amber-400/15 px-3 py-2 text-sm font-semibold text-amber-700 ring-1 ring-inset ring-amber-400/40 transition-colors hover:bg-amber-400/25 disabled:cursor-not-allowed disabled:opacity-50 dark:text-amber-300"
              >
                <ArrowLeftRight className="h-4 w-4" aria-hidden />
                Counter-offer
              </button>
              <button
                type="button"
                onClick={() => setConfirmReject(true)}
                disabled={isWorking}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-red-500/10 px-4 py-2 text-sm font-semibold text-red-700 ring-1 ring-inset ring-red-500/40 transition-colors hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-50 dark:text-red-300"
              >
                <X className="h-4 w-4" aria-hidden />
                Reject
              </button>
              <Link
                prefetch={false}
                href={`/messages?with=${otherId}`}
                className="btn-ghost inline-flex flex-1 items-center justify-center"
              >
                <MessageCircle className="h-4 w-4" aria-hidden />
                Message
              </Link>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void act('CANCEL')}
              disabled={isWorking}
              className="btn-ghost flex-1"
            >
              <X className="h-4 w-4" aria-hidden />
              Cancel offer
            </button>
          )}
        </div>
      ) : null}
      {previewCard ? (
        // Portalled: the trade's `.panel` has a backdrop filter, which would
        // pin a `fixed` overlay to that one trade instead of the screen.
        <CardDetailsModal
          card={toDisplayCardFromTrade(previewCard)}
          portal
          // Only a copy I put in an open offer is certainly still mine; after
          // the trade settles, either copy may have moved on.
          owner={
            pending && give.includes(previewCard)
              ? {
                  userCardId: previewCard.userCardId,
                  inAuction: false,
                  isFavorite: false,
                  lockReason: 'Pending trade',
                }
              : null
          }
          isPro={isPro}
          notify={notify}
          onClose={() => setPreviewCard(null)}
          onChanged={onChanged}
        />
      ) : null}
      {confirmReject ? (
        <ConfirmDialog
          title={`Reject ${other}'s offer?`}
          confirmLabel="Reject"
          danger
          onCancel={() => setConfirmReject(false)}
          onConfirm={() => {
            setConfirmReject(false);
            void act('REJECT');
          }}
        />
      ) : null}
      {confirmAccept ? (
        <ConfirmDialog
          title={`Accept ${other}'s offer?`}
          confirmLabel="Accept trade"
          onCancel={() => setConfirmAccept(false)}
          onConfirm={() => {
            setConfirmAccept(false);
            void act('ACCEPT');
          }}
        >
          <p>
            <span className="font-semibold text-ink">You give:</span> {sideSummary(give, giveCoins)}
          </p>
          <p className="mt-1">
            <span className="font-semibold text-ink">You receive:</span>{' '}
            {sideSummary(receive, receiveCoins)}
          </p>
          <p className="mt-2">The swap happens at once and cannot be undone.</p>
        </ConfirmDialog>
      ) : null}
    </article>
  );
}

/** One side of a trade in words, for the accept dialog. */
function sideSummary(slots: TradeView['offeredCards'], coins: number): string {
  const parts = groupCopies(slots).map(
    ({ slot, count }) =>
      `${slot.card.displayTitle}${slot.card.variant?.isShiny ? ' (shiny)' : ''}${count > 1 ? ` ×${count}` : ''}`,
  );
  if (coins > 0) parts.push(formatWikicoins(coins));
  return parts.length > 0 ? parts.join(', ') : 'nothing';
}

function cancelledNote(invalidatedTrades: number, invalidatedAuctions: number): string | null {
  const cancelled = [
    invalidatedTrades > 0 ? formatCount(invalidatedTrades, 'other offer') : null,
    invalidatedAuctions > 0 ? formatCount(invalidatedAuctions, 'auction') : null,
  ].filter((part): part is string => part !== null);
  if (cancelled.length === 0) return null;
  const verb = invalidatedTrades + invalidatedAuctions === 1 ? 'was' : 'were';
  return `${cancelled.join(' and ')} on those cards ${verb} cancelled.`;
}

function SideColumn({
  title,
  slots,
  coins,
  incoming,
  roomy = false,
  single = false,
  onCardClick,
}: {
  title: string;
  slots: TradeView['offeredCards'];
  coins: number;
  /** Coins on this side come to the viewer, so they read as a gain ("+"). */
  incoming: boolean;
  /** Larger cards, for the window after a trade. */
  roomy?: boolean;
  /** At most one card, with the other side beside it even on a phone. */
  single?: boolean;
  onCardClick?: (slot: TradeView['offeredCards'][number]) => void;
}) {
  return (
    <div>
      <h3 className="mb-2 text-xs font-semibold text-ink-secondary">{title}</h3>
      {slots.length > 0 ? (
        <ul
          className={
            roomy
              ? 'grid grid-cols-2 gap-3'
              : single
                ? 'grid max-w-[8rem] sm:max-w-none'
                : 'grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-3 lg:gap-3 min-[1400px]:grid-cols-4'
          }
        >
          {groupCopies(slots).map(({ slot, count }) => (
            <li key={slot.userCardId} className="min-w-0 space-y-1">
              <div className="relative">
                <WikiCard
                  card={toDisplayCardFromTrade(slot)}
                  gridDensity={roomy ? undefined : 'small'}
                  action={null}
                  onSelect={onCardClick ? () => onCardClick(slot) : undefined}
                />
                {count > 1 ? (
                  <span
                    aria-label={`${count} copies`}
                    className="pointer-events-none absolute right-1.5 top-1.5 z-30 rounded-md bg-slate-950/80 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white shadow-sm"
                  >
                    ×{count}
                  </span>
                ) : null}
              </div>
              {slot.forYou && !(roomy && slot.forYou.owned > 0) ? (
                <ForYouBadges owned={slot.forYou.owned} onWishlist={slot.forYou.onWishlist} />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {coins > 0 ? (
        <p
          className={cn(
            'flex items-center gap-1.5 rounded-lg bg-surface-sunken px-2.5 py-1.5 text-sm ring-1 ring-surface-border',
            slots.length > 0 && 'mt-2',
          )}
        >
          <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
          <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300">
            {incoming ? '+' : ''}
            {formatNumber(coins)}
            <span className="sr-only"> WikiCoins</span>
          </span>
        </p>
      ) : null}
      {slots.length === 0 && coins === 0 ? (
        <p className="rounded-lg bg-surface-sunken px-3 py-3 text-sm text-ink-muted ring-1 ring-surface-border">
          Nothing
        </p>
      ) : null}
    </div>
  );
}

/** What a card you would receive means for your collection. */
function ForYouBadges({ owned, onWishlist }: { owned: number; onWishlist: boolean }) {
  return (
    <span className="flex flex-wrap gap-1">
      {onWishlist ? (
        <span className="inline-flex items-center gap-0.5 rounded bg-pink-500/10 px-1 text-[10px] font-medium text-pink-700 dark:text-pink-300">
          <Heart className="h-2.5 w-2.5" aria-hidden />
          On your wishlist
        </span>
      ) : null}
      {owned === 0 ? (
        <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/10 px-1 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
          <Sparkles className="h-2.5 w-2.5" aria-hidden />
          New for you
        </span>
      ) : (
        <span className="rounded bg-slate-500/10 px-1 text-[10px] text-ink-muted">
          You own {owned}
        </span>
      )}
    </span>
  );
}

/**
 * Estimated worth of each side: every card at its usual price plus coins.
 * A hint only - players may still send or accept an uneven offer.
 */
function ValueCheck({
  give,
  giveCoins,
  receive,
  receiveCoins,
}: {
  give: TradeView['offeredCards'];
  giveCoins: number;
  receive: TradeView['offeredCards'];
  receiveCoins: number;
}) {
  const worth = (slots: TradeView['offeredCards']) =>
    slots.reduce(
      (sum, slot) => sum + botCardValue(slot.card.rarity as RarityTier, slot.card.id),
      0,
    );
  const giveValue = worth(give) + giveCoins;
  const receiveValue = worth(receive) + receiveCoins;
  const balance = tradeBalance(giveValue, receiveValue);
  return (
    <div
      data-testid="trade-value-check"
      title="Estimated from each card's usual price, plus WikiCoins."
      className="rounded-lg bg-surface-sunken px-3 py-2 ring-1 ring-surface-border"
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-ink-muted">Value check</span>
        <span
          className={cn(
            'font-semibold',
            balance.tone === 'fair'
              ? 'text-emerald-700 dark:text-emerald-300'
              : 'text-amber-700 dark:text-amber-300',
          )}
        >
          {balance.label}
        </span>
      </div>
      <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-blue-400/70" aria-hidden>
        <div
          className="bg-amber-400"
          style={{ width: `${Math.round(balance.giveShare * 100)}%` }}
        />
      </div>
      <div className="mt-1 flex justify-between font-mono text-[11px] tabular-nums text-ink-muted">
        <span>Your side ≈ {formatNumber(giveValue)}</span>
        <span>Their side ≈ {formatNumber(receiveValue)}</span>
      </div>
    </div>
  );
}

function StatusPill({ label, tone }: { label: string; tone: TradeTone }) {
  return (
    <span
      className={cn(
        'rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset',
        tone === 'pending' && 'bg-blue-500/10 text-blue-700 ring-blue-500/30 dark:text-blue-300',
        tone === 'done' &&
          'bg-emerald-500/10 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300',
        tone === 'declined' && 'bg-red-500/10 text-red-700 ring-red-500/30 dark:text-red-300',
        tone === 'muted' && 'bg-slate-500/10 text-ink-muted ring-slate-500/30',
      )}
    >
      {label}
    </span>
  );
}

/**
 * A settled trade on one line. A gift gets a ribbon and its note, so a
 * "Merry Christmas!" with one coin reads as a present, not a deal.
 */
function SettledTradeRow({
  other,
  otherId,
  gift,
  give,
  receive,
  note,
  label,
  tone,
  reason,
  at,
  onOpen,
}: {
  other: string;
  otherId: string;
  gift: 'to-you' | 'from-you' | null;
  give: string;
  receive: string;
  note: string | null;
  label: string;
  tone: TradeTone;
  reason: string | null;
  at: string;
  onOpen: () => void;
}) {
  const when = new Date(at);
  const profile = (
    <Link
      prefetch={false}
      href={`/profile?userId=${otherId}`}
      className="font-semibold text-ink hover:underline"
    >
      <span translate="no">{other}</span>
    </Link>
  );
  return (
    <article
      className={cn(
        'panel flex items-center gap-3 px-3 py-2.5',
        gift &&
          'bg-gradient-to-r from-pink-500/10 to-transparent ring-1 ring-inset ring-pink-500/25',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'grid h-9 w-9 shrink-0 place-items-center rounded-full',
          gift
            ? 'bg-pink-500/15 text-pink-600 dark:text-pink-300'
            : 'bg-surface-sunken text-ink-muted ring-1 ring-inset ring-surface-border',
        )}
      >
        {gift ? <Gift className="h-4 w-4" /> : <ArrowLeftRight className="h-4 w-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-ink-body max-sm:line-clamp-3 sm:truncate">
          {gift === 'to-you' ? (
            <>
              {profile} sent you {receive}
            </>
          ) : gift === 'from-you' ? (
            <>
              You sent {profile} {give}
            </>
          ) : (
            <>
              {/* Who first: it must not be what a narrow line cuts off. */}
              {profile}: {give} for {receive}
            </>
          )}
        </p>
        <p className="truncate text-xs text-ink-muted">
          {/* The date first: a long note is cut at the end of the line. */}
          <time
            dateTime={at}
            title={when.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}
          >
            {timeAgo(when)}
          </time>
          {reason ? (
            <>
              {' · '}
              <span>{reason}</span>
            </>
          ) : null}
          {note ? <span className="italic"> · “{note}”</span> : null}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row sm:items-center sm:gap-3">
        {gift ? null : <StatusPill label={label} tone={tone} />}
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Show the trade with ${other}`}
          className="btn-ghost tap-area relative !px-2.5 !py-1 text-xs"
        >
          Details
        </button>
      </div>
    </article>
  );
}
