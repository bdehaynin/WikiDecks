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

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  ArrowLeftRight,
  Check,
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
  type TradeView,
} from '@/lib/api-client';
import { formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { RarityBadge } from './rarity-badge';
import { TradeProposalModal, type CounterPrefill } from './trade-proposal-modal';
import { PlayerPickerModal } from './player-picker-modal';
import { useToast } from './toast-provider';
import { usePlayer } from './player-provider';
import { WikicoinIcon } from './wikicoin-icon';
import { EmptyState } from './empty-state';
import type { RarityTier } from '@/lib/scoring';

type Tab = 'incoming' | 'outgoing' | 'history';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'incoming', label: 'Received' },
  { id: 'outgoing', label: 'Sent' },
  { id: 'history', label: 'History' },
];

export function TradesView() {
  const { data: session, status } = useSession();
  const { coins, refresh: refreshBalance } = usePlayer();

  const [buckets, setBuckets] = useState<TradeBuckets>({ incoming: [], outgoing: [], history: [] });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('incoming');
  const [proposeTarget, setProposeTarget] = useState<{ id: string; username: string } | null>(null);
  const [counterTarget, setCounterTarget] = useState<TradeView | null>(null);
  const [showLookup, setShowLookup] = useState(false);
  const { notify } = useToast();

  const refresh = useCallback(async () => {
    setError(null);
    try {
      setBuckets(await listTrades());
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
          <h2 className="text-lg font-semibold text-white">Sign in to trade cards</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">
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
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-white">Trades</h1>
          <p className="mt-1 text-sm text-slate-400">Manage trade offers with your friends.</p>
        </div>
        <div className="flex items-center gap-3">
          <div
            className="inline-flex items-center gap-2 rounded-xl border border-surface-border bg-surface-raised/50 px-3 py-2 font-mono text-sm tabular-nums text-slate-100"
            aria-label={`WikiCoins: ${coins === null ? 'loading' : formatWikicoins(coins)}`}
          >
            <WikicoinIcon className="h-4 w-4 text-emerald-400" />
            {coins === null ? '—' : formatWikicoins(coins)}
          </div>
          <button type="button" onClick={() => setShowLookup(true)} className="btn-primary">
            <Plus className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">Propose a trade</span>
            <span className="sm:hidden">Trade</span>
          </button>
        </div>
      </header>

      <div className="panel flex items-center gap-1.5 p-2">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => setTab(entry.id)}
            aria-pressed={tab === entry.id}
            className={cn(
              'inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2.5 text-sm transition-colors sm:gap-2 sm:px-4',
              tab === entry.id
                ? 'bg-surface-raised text-emerald-300 ring-1 ring-surface-border'
                : 'text-slate-400 hover:bg-surface-raised/60 hover:text-slate-200',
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
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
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
                onBalanceChanged={refreshBalance}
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
          onCreated={() => {
            setProposeTarget(null);
            notify('Trade offer sent.', 'success');
            setTab('outgoing');
            setIsLoading(true);
            void refresh();
          }}
        />
      ) : null}

      {counterTarget ? (
        <TradeProposalModal
          receiverId={counterTarget.sender.id}
          receiverUsername={counterTarget.sender.username}
          onClose={() => setCounterTarget(null)}
          onCreated={() => {
            setCounterTarget(null);
            notify('Counter-offer sent.', 'success');
            setTab('outgoing');
            setIsLoading(true);
            void refresh();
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
  onBalanceChanged,
  onCounter,
}: {
  trade: TradeView;
  selfId: string;
  onChanged: () => void;
  onBalanceChanged: () => Promise<void>;
  onCounter: (trade: TradeView) => void;
}) {
  const [isWorking, setIsWorking] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { notify } = useToast();

  const isSender = trade.sender.id === selfId;
  const senderSlots = trade.offeredCards.filter((slot) => slot.side === 'SENDER');
  const receiverSlots = trade.offeredCards.filter((slot) => slot.side === 'RECEIVER');

  const pending = trade.status === 'PENDING';
  const other = isSender ? trade.receiver.username : trade.sender.username;
  const otherId = isSender ? trade.receiver.id : trade.sender.id;

  async function act(action: 'ACCEPT' | 'REJECT' | 'CANCEL') {
    setIsWorking(true);
    setFeedback(null);
    try {
      const result = await respondTrade(trade.id, action);
      if (action === 'ACCEPT' || action === 'CANCEL') await onBalanceChanged();
      if (action === 'ACCEPT') {
        notify('Trade completed.', 'success');
      }
      if (action === 'ACCEPT' && (result.invalidatedTrades > 0 || result.invalidatedAuctions > 0)) {
        setFeedback(
          `Swapped. ${result.invalidatedTrades} rival trade${result.invalidatedTrades === 1 ? '' : 's'} and ${result.invalidatedAuctions} auction${result.invalidatedAuctions === 1 ? '' : 's'} on those cards were cancelled.`,
        );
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
    <article className="panel space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <h2 className="min-w-0 flex-1 text-sm font-semibold text-white">
          {isSender ? (
            <>
              To <span className="text-emerald-300">{other}</span>
            </>
          ) : (
            <>
              From <span className="text-emerald-300">{other}</span>
            </>
          )}
        </h2>
        <StatusPill status={trade.status} />
        <span className="text-xs tabular-nums text-slate-500">
          {new Date(trade.createdAt).toLocaleDateString()}
        </span>
        {pending && !isSender ? (
          <Link
            href={`/messages?with=${otherId}`}
            className="btn-ghost inline-flex items-center gap-2"
          >
            <MessageCircle className="h-4 w-4" aria-hidden />
            Message
          </Link>
        ) : null}
      </div>

      {trade.senderNote ? (
        <p className="rounded-lg bg-surface-sunken px-3 py-2 text-xs italic text-slate-400 ring-1 ring-surface-border">
          “{trade.senderNote}”
        </p>
      ) : null}

      <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <SideColumn
          title={isSender ? 'Your offer' : `${other} offers`}
          slots={senderSlots}
          coins={trade.senderCoins}
        />
        <ArrowLeftRight className="mx-auto hidden h-5 w-5 text-slate-500 md:block" aria-hidden />
        <SideColumn
          title={isSender ? `In exchange for ${other}'s cards` : 'In exchange for your cards'}
          slots={receiverSlots}
          coins={trade.receiverCoins}
        />
      </div>

      {feedback ? (
        <p
          role="status"
          className="rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs text-blue-200"
        >
          {feedback}
        </p>
      ) : null}

      {pending ? (
        <div className="flex flex-wrap gap-2 border-t border-surface-border pt-3">
          {!isSender ? (
            <>
              <button
                type="button"
                onClick={() => void act('ACCEPT')}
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
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-amber-400/15 px-4 py-2 text-sm font-semibold text-amber-300 ring-1 ring-inset ring-amber-400/40 transition-colors hover:bg-amber-400/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ArrowLeftRight className="h-4 w-4" aria-hidden />
                Counter-offer
              </button>
              <button
                type="button"
                onClick={() => void act('REJECT')}
                disabled={isWorking}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-red-500/10 px-4 py-2 text-sm font-semibold text-red-300 ring-1 ring-inset ring-red-500/40 transition-colors hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <X className="h-4 w-4" aria-hidden />
                Reject
              </button>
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
    </article>
  );
}

function SideColumn({
  title,
  slots,
  coins,
}: {
  title: string;
  slots: TradeView['offeredCards'];
  coins: number;
}) {
  return (
    <div>
      <h3 className="mb-2 text-xs font-medium text-slate-400">{title}</h3>
      <ul className="flex flex-wrap gap-2">
        {slots.map((slot) => (
          <li
            key={slot.userCardId}
            className="flex min-w-0 max-w-full items-center gap-1.5 rounded-lg bg-surface-sunken px-2.5 py-2 text-sm ring-1 ring-surface-border"
          >
            <span className="min-w-0 truncate text-slate-200">{slot.card.displayTitle}</span>
            {slot.isShiny ? (
              <span className="text-amber-300" aria-label="Shiny card">
                ✦
              </span>
            ) : null}
            <RarityBadge
              rarity={slot.card.rarity as RarityTier}
              className="px-1.5 py-0 text-[9px]"
            />
          </li>
        ))}
        {slots.length === 0 && coins === 0 ? (
          <li className="rounded-lg border border-dashed border-surface-border px-3 py-2 text-xs text-slate-500">
            No cards in this offer
          </li>
        ) : null}
        {coins > 0 ? (
          <li className="flex items-center gap-1.5 rounded-lg bg-surface-sunken px-2.5 py-1.5 text-sm ring-1 ring-surface-border">
            <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
            <span className="font-mono tabular-nums text-amber-300">+{formatWikicoins(coins)}</span>
          </li>
        ) : null}
      </ul>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const label =
    status === 'PENDING'
      ? 'Pending'
      : status === 'ACCEPTED'
        ? 'Accepted'
        : status === 'REJECTED'
          ? 'Declined'
          : status === 'CANCELLED'
            ? 'Cancelled'
            : status === 'COUNTERED'
              ? 'Counter-offered'
              : status === 'EXPIRED'
                ? 'Expired'
                : status;
  return (
    <span
      className={cn(
        'rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider ring-1 ring-inset',
        status === 'PENDING' && 'bg-blue-500/10 text-blue-300 ring-blue-500/30',
        status === 'ACCEPTED' && 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30',
        status === 'REJECTED' && 'bg-red-500/10 text-red-300 ring-red-500/30',
        status === 'CANCELLED' && 'bg-slate-500/10 text-slate-400 ring-slate-500/30',
        status === 'COUNTERED' && 'bg-violet-500/10 text-violet-300 ring-violet-500/30',
        status === 'EXPIRED' && 'bg-orange-500/10 text-orange-300 ring-orange-500/30',
      )}
    >
      {label}
    </span>
  );
}
