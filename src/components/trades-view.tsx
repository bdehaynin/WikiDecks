'use client';

/**
 * components/trades-view.tsx
 * ---------------------------------------------------------------------------
 * The trade hub: incoming requests, sent offers and settled history, plus a
 * "new trade" flow (player picker → two-tab offer editor, pre-filled when
 * countering).
 *
 * Every trade card shows both sides - "You give" vs "You receive" - with
 * power totals so fairness is readable at a glance. Mutations re-fetch the
 * buckets: a trade answered elsewhere must never linger as answerable.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import Image from 'next/image';
import {
  ArrowLeftRight,
  Check,
  Eye,
  EyeOff,
  Inbox,
  Loader2,
  LogIn,
  MessageCircle,
  Plus,
  SendHorizontal,
  X,
} from 'lucide-react';

import {
  errorMessage,
  listTrades,
  respondTrade,
  type TradeBuckets,
  type TradeOutcome,
  type TradeView,
} from '@/lib/api-client';
import { formatCount, formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';
import { matchesBlockedWords } from '@/lib/content-preferences';
import { useArtworkBlur, useBlockedWords } from '@/lib/settings';
import { sentOfferNotice, tradeOutcome, type TradeTone } from '@/lib/trades';

import { ConfirmDialog } from './confirm-dialog';
import { RarityBadge } from './rarity-badge';
import { TradeProposalModal, type CounterPrefill } from './trade-proposal-modal';
import { PlayerPickerModal } from './player-picker-modal';
import { useToast } from './toast-provider';
import { WikicoinIcon } from './wikicoin-icon';
import { EmptyState } from './empty-state';
import { usePlayer } from './player-provider';
import type { RarityTier } from '@/lib/scoring';

type Tab = 'incoming' | 'outgoing' | 'history';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'incoming', label: 'Received' },
  { id: 'outgoing', label: 'Sent' },
  { id: 'history', label: 'History' },
];

export function TradesView() {
  const { data: session, status } = useSession();

  const [buckets, setBuckets] = useState<TradeBuckets>({ incoming: [], outgoing: [], history: [] });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('incoming');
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

  // The first load opens the first tab with something in it, so a player
  // with only sent offers does not land on an empty Received list.
  const pickedFirstTab = useRef(false);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const next = await listTrades();
      setBuckets(next);
      if (!pickedFirstTab.current) {
        pickedFirstTab.current = true;
        if (next.incoming.length === 0) {
          if (next.outgoing.length > 0) setTab('outgoing');
          else if (next.history.length > 0) setTab('history');
        }
      }
    } catch (cause) {
      const message = errorMessage(cause, 'Could not load trades.');
      setError(message);
      notify(message);
    } finally {
      setIsLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (status === 'loading') {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!session?.user) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <ArrowLeftRight className="h-10 w-10 text-slate-600" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to trade cards</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">
            Trade proposals and swaps live on your account.
          </p>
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

  const visible = buckets[tab];

  return (
    <div className="space-y-4">
      <div className="panel flex flex-wrap items-center gap-2 p-3">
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
              'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors',
              tab === entry.id
                ? 'bg-surface-raised text-ink ring-1 ring-surface-border'
                : 'hover:bg-surface-raised/60 text-ink-muted hover:text-ink-body',
            )}
          >
            {entry.id === 'incoming' ? (
              <Inbox className="h-4 w-4" aria-hidden />
            ) : entry.id === 'outgoing' ? (
              <SendHorizontal className="h-4 w-4" aria-hidden />
            ) : (
              <Check className="h-4 w-4" aria-hidden />
            )}
            {entry.label}
            <span className="font-mono text-xs tabular-nums opacity-70">
              {buckets[entry.id].length}
            </span>
          </button>
        ))}
        <button type="button" onClick={() => setShowLookup(true)} className="btn-primary ml-auto">
          <Plus className="h-4 w-4" aria-hidden />
          New trade
        </button>
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}

      {isLoading ? (
        <div className="panel flex h-48 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
          <span className="sr-only">Loading trades</span>
        </div>
      ) : visible.length > 0 ? (
        <ul className="space-y-4">
          {visible.map((trade) => (
            <li key={trade.id}>
              <TradeCard
                trade={trade}
                selfId={session.user.id}
                onChanged={refresh}
                onCounter={setCounterTarget}
              />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={<ArrowLeftRight className="h-9 w-9 text-slate-600" aria-hidden />}
          title={
            tab === 'incoming'
              ? 'No incoming requests'
              : tab === 'outgoing'
                ? 'No sent offers'
                : 'No trade history yet'
          }
          description={
            tab === 'history'
              ? 'Completed, declined, and cancelled offers appear here.'
              : 'Choose New trade to send an offer.'
          }
          action={
            tab !== 'history' ? (
              <button
                type="button"
                onClick={() => setShowLookup(true)}
                className="btn-primary mt-1"
              >
                <Plus className="h-4 w-4" aria-hidden />
                New trade
              </button>
            ) : undefined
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
          onClose={() => setProposeTarget(null)}
          onCreated={(outcome) => {
            const username = proposeTarget.username;
            setProposeTarget(null);
            afterSending(outcome, username, false);
          }}
        />
      ) : null}

      {counterTarget ? (
        <TradeProposalModal
          receiverId={counterTarget.sender.id}
          receiverUsername={counterTarget.sender.username}
          onClose={() => setCounterTarget(null)}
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
  onCounter,
}: {
  trade: TradeView;
  selfId: string;
  onChanged: () => void;
  onCounter: (trade: TradeView) => void;
}) {
  const [isWorking, setIsWorking] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [previewCard, setPreviewCard] = useState<TradeView['offeredCards'][number] | null>(null);
  const [confirmAccept, setConfirmAccept] = useState(false);
  const { notify } = useToast();
  const { refresh: refreshPlayer } = usePlayer();

  const isSender = trade.sender.id === selfId;
  const give = trade.offeredCards.filter((slot) =>
    isSender ? slot.side === 'SENDER' : slot.side === 'RECEIVER',
  );
  const receive = trade.offeredCards.filter((slot) =>
    isSender ? slot.side === 'RECEIVER' : slot.side === 'SENDER',
  );
  const givePower = give.reduce((sum, slot) => sum + slot.card.power, 0);
  const receivePower = receive.reduce((sum, slot) => sum + slot.card.power, 0);
  // Coin stakes from my side's perspective.
  const giveCoins = isSender ? trade.senderCoins : trade.receiverCoins;
  const receiveCoins = isSender ? trade.receiverCoins : trade.senderCoins;

  const pending = trade.status === 'PENDING';
  const outcome = tradeOutcome(trade.status, trade.receiverNote);
  const other = isSender ? trade.receiver.username : trade.sender.username;
  const otherId = isSender ? trade.receiver.id : trade.sender.id;

  async function act(action: 'ACCEPT' | 'REJECT' | 'CANCEL') {
    setIsWorking(true);
    setFeedback(null);
    try {
      const result = await respondTrade(trade.id, action);
      if (action === 'ACCEPT') {
        void refreshPlayer();
        // A toast, not inline feedback: the refresh below moves this trade
        // out of the Received list, so a message on the card would vanish.
        notify(acceptedMessage(result.invalidatedTrades, result.invalidatedAuctions), 'success');
      }
      onChanged();
    } catch (cause) {
      const message = errorMessage(cause, 'Could not update this trade. Refresh and try again.');
      setFeedback(message);
      notify(message);
    } finally {
      setIsWorking(false);
    }
  }

  return (
    <article className="panel space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-ink">
          {isSender ? (
            <>
              Offer to <span className="text-blue-700 dark:text-blue-300">{other}</span>
            </>
          ) : (
            <>
              Request from <span className="text-blue-700 dark:text-blue-300">{other}</span>
            </>
          )}
        </h2>
        <StatusPill label={outcome.label} tone={outcome.tone} />
        <span className="ml-auto text-[11px] tabular-nums text-slate-500">
          {trade.resolvedAt && !pending
            ? `${outcome.label} ${new Date(trade.resolvedAt).toLocaleDateString()}`
            : `Sent ${new Date(trade.createdAt).toLocaleDateString()}`}
        </span>
      </div>

      {outcome.reason ? <p className="text-xs text-ink-muted">{outcome.reason}</p> : null}

      {trade.senderNote ? (
        <p className="rounded-lg bg-surface-sunken px-3 py-2 text-xs italic text-ink-muted ring-1 ring-surface-border">
          “{trade.senderNote}”
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <SideColumn
          title="You give"
          power={givePower}
          slots={give}
          coins={giveCoins}
          onCardClick={setPreviewCard}
        />
        <SideColumn
          title="You receive"
          power={receivePower}
          slots={receive}
          coins={receiveCoins}
          onCardClick={setPreviewCard}
        />
      </div>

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
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-emerald-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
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
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-amber-400/15 px-4 py-2 text-sm font-semibold text-amber-700 ring-1 ring-inset ring-amber-400/40 transition-colors hover:bg-amber-400/25 disabled:cursor-not-allowed disabled:opacity-50 dark:text-amber-300"
              >
                <ArrowLeftRight className="h-4 w-4" aria-hidden />
                Counter-offer
              </button>
              <button
                type="button"
                onClick={() => void act('REJECT')}
                disabled={isWorking}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-red-500/10 px-4 py-2 text-sm font-semibold text-red-700 ring-1 ring-inset ring-red-500/40 transition-colors hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-50 dark:text-red-300"
              >
                <X className="h-4 w-4" aria-hidden />
                Reject
              </button>
              <Link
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
        <TradeCardPreview slot={previewCard} onClose={() => setPreviewCard(null)} />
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
  const parts = slots.map((slot) => slot.card.displayTitle);
  if (coins > 0) parts.push(formatWikicoins(coins));
  return parts.length > 0 ? parts.join(', ') : 'nothing';
}

function acceptedMessage(invalidatedTrades: number, invalidatedAuctions: number): string {
  const cancelled = [
    invalidatedTrades > 0 ? formatCount(invalidatedTrades, 'other offer') : null,
    invalidatedAuctions > 0 ? formatCount(invalidatedAuctions, 'auction') : null,
  ].filter((part): part is string => part !== null);
  if (cancelled.length === 0) return 'Trade completed.';
  const verb = invalidatedTrades + invalidatedAuctions === 1 ? 'was' : 'were';
  return `Trade completed. ${cancelled.join(' and ')} on those cards ${verb} cancelled.`;
}

function SideColumn({
  title,
  power,
  slots,
  coins,
  onCardClick,
}: {
  title: string;
  power: number;
  slots: TradeView['offeredCards'];
  coins: number;
  onCardClick: (slot: TradeView['offeredCards'][number]) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <h3 className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">{title}</h3>
        <span className="font-mono text-xs tabular-nums text-amber-700 dark:text-amber-300">
          {formatNumber(power)} PWR
        </span>
      </div>
      <ul className="space-y-1.5">
        {slots.map((slot) => (
          <li key={slot.userCardId}>
            <button
              type="button"
              onClick={() => onCardClick(slot)}
              aria-label={`View card: ${slot.card.displayTitle}`}
              className="flex w-full items-center gap-2 rounded-lg bg-surface-sunken px-2.5 py-1.5 text-left text-sm ring-1 ring-surface-border transition hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            >
              <Eye className="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-300" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-ink-body">
                {slot.card.displayTitle}
              </span>
              <RarityBadge rarity={slot.card.rarity as RarityTier} />
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-muted">
                {slot.card.atk}/{slot.card.def}
              </span>
            </button>
          </li>
        ))}
        {coins > 0 ? (
          <li className="flex items-center gap-1.5 rounded-lg bg-surface-sunken px-2.5 py-1.5 text-sm ring-1 ring-surface-border">
            <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
            <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300">
              +{formatWikicoins(coins)}
            </span>
          </li>
        ) : null}
      </ul>
      {slots.length === 0 && coins === 0 ? (
        <p className="rounded-lg bg-surface-sunken px-3 py-3 text-sm text-slate-500 ring-1 ring-surface-border">
          Nothing on this side
        </p>
      ) : null}
    </div>
  );
}

function TradeCardPreview({
  slot,
  onClose,
}: {
  slot: TradeView['offeredCards'][number];
  onClose: () => void;
}) {
  // Same rule as the card face (`wiki-card.tsx`): flagged or blocked-word
  // artwork stays blurred until the player peeks, unless they turned the
  // blur off in Settings.
  const [blurArtwork] = useArtworkBlur();
  const [blockedWords] = useBlockedWords();
  const [revealed, setRevealed] = useState(false);
  const sensitive =
    slot.card.isSensitive === true ||
    matchesBlockedWords(blockedWords, slot.card.displayTitle, slot.card.snippet, slot.card.extract);
  const canBlur = blurArtwork && sensitive;
  const blurred = canBlur && !revealed;
  // Rendered on <body>: the trade's `.panel` has a backdrop filter, which
  // would pin a `fixed` overlay to that one trade box instead of the screen.
  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="presentation"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`Card details: ${slot.card.displayTitle}`}
        className="panel w-full max-w-sm overflow-hidden p-4"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="truncate font-semibold text-ink">{slot.card.displayTitle}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close card details"
            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-raised hover:text-ink-body"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        {slot.card.imageUrl ? (
          <div className="relative mb-3 overflow-hidden rounded-lg">
            <Image
              src={slot.card.imageUrl}
              alt=""
              width={600}
              height={420}
              unoptimized
              data-testid="trade-preview-artwork"
              className={cn(
                'max-h-56 w-full bg-surface-sunken object-contain',
                blurred && 'scale-110 blur-md',
              )}
            />
            {canBlur ? (
              <button
                type="button"
                onClick={() => setRevealed((value) => !value)}
                aria-pressed={revealed}
                className="absolute bottom-2 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-medium text-white ring-1 ring-white/30 transition-colors hover:bg-black/85"
              >
                {revealed ? (
                  <EyeOff className="h-3 w-3" aria-hidden />
                ) : (
                  <Eye className="h-3 w-3" aria-hidden />
                )}
                {revealed ? 'Blur' : 'Click to reveal'}
              </button>
            ) : null}
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-3">
          <RarityBadge rarity={slot.card.rarity as RarityTier} />
          <span className="font-mono text-xs tabular-nums text-ink-muted">
            ATK {formatNumber(slot.card.atk)} · DEF {formatNumber(slot.card.def)}
          </span>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-ink-body">
          {slot.card.extract || slot.card.snippet || slot.card.wikiTitle}
        </p>
      </section>
    </div>,
    document.body,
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
