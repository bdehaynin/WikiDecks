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
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { RarityBadge } from './rarity-badge';
import { TradeProposalModal, type CounterPrefill } from './trade-proposal-modal';
import { PlayerPickerModal } from './player-picker-modal';
import { useToast } from './toast-provider';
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
    <div className="space-y-4">
      <div className="panel flex flex-wrap items-center gap-2 p-3">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => setTab(entry.id)}
            aria-pressed={tab === entry.id}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors',
              tab === entry.id
                ? 'bg-surface-raised text-white ring-1 ring-surface-border'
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
        <button type="button" onClick={() => setShowLookup(true)} className="btn-primary ml-auto">
          <Plus className="h-4 w-4" aria-hidden />
          New trade
        </button>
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
                : 'No settled trades yet'
          }
          description={
            tab === 'history'
              ? 'Accepted, rejected and cancelled trades land here.'
              : 'Propose a swap from a username, or from a guildmate on the roster.'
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
            notify('Trade proposed - it is waiting on their board.', 'success');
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
            notify('Counter-offer sent - it is waiting on their board.', 'success');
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
  onCounter,
}: {
  trade: TradeView;
  selfId: string;
  onChanged: () => void;
  onCounter: (trade: TradeView) => void;
}) {
  const [isWorking, setIsWorking] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { notify } = useToast();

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
  const other = isSender ? trade.receiver.username : trade.sender.username;
  const otherId = isSender ? trade.receiver.id : trade.sender.id;

  async function act(action: 'ACCEPT' | 'REJECT' | 'CANCEL') {
    setIsWorking(true);
    setFeedback(null);
    try {
      const result = await respondTrade(trade.id, action);
      if (action === 'ACCEPT') {
        notify('Swap complete. The cards changed hands.', 'success');
      }
      if (action === 'ACCEPT' && (result.invalidatedTrades > 0 || result.invalidatedAuctions > 0)) {
        setFeedback(
          `Swapped. ${result.invalidatedTrades} rival trade${result.invalidatedTrades === 1 ? '' : 's'} and ${result.invalidatedAuctions} auction${result.invalidatedAuctions === 1 ? '' : 's'} on those cards were cancelled.`,
        );
      }
      onChanged();
    } catch (cause) {
      const message = errorMessage(cause, 'That did not go through. The trade may have changed.');
      setFeedback(message);
      notify(message);
    } finally {
      setIsWorking(false);
    }
  }

  return (
    <article className="panel space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-white">
          {isSender ? (
            <>
              Offer to <span className="text-blue-300">{other}</span>
            </>
          ) : (
            <>
              Request from <span className="text-blue-300">{other}</span>
            </>
          )}
        </h2>
        <StatusPill status={trade.status} />
        <span className="ml-auto text-[11px] tabular-nums text-slate-500">
          {new Date(trade.createdAt).toLocaleDateString()}
        </span>
      </div>

      {trade.senderNote ? (
        <p className="rounded-lg bg-surface-sunken px-3 py-2 text-xs italic text-slate-400 ring-1 ring-surface-border">
          “{trade.senderNote}”
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <SideColumn title="You give" power={givePower} slots={give} coins={giveCoins} />
        <SideColumn title="You receive" power={receivePower} slots={receive} coins={receiveCoins} />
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
        <div className="flex flex-wrap gap-2">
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
    </article>
  );
}

function SideColumn({
  title,
  power,
  slots,
  coins,
}: {
  title: string;
  power: number;
  slots: TradeView['offeredCards'];
  coins: number;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <h3 className="text-[11px] font-medium uppercase tracking-wider text-slate-400">{title}</h3>
        <span className="font-mono text-xs tabular-nums text-amber-300">
          {formatNumber(power)} PWR
        </span>
      </div>
      <ul className="space-y-1.5">
        {slots.map((slot) => (
          <li
            key={slot.userCardId}
            className="flex items-center gap-2 rounded-lg bg-surface-sunken px-2.5 py-1.5 text-sm ring-1 ring-surface-border"
          >
            <span className="min-w-0 flex-1 truncate text-slate-200">{slot.card.displayTitle}</span>
            <RarityBadge rarity={slot.card.rarity as RarityTier} />
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
              {slot.card.atk}/{slot.card.def}
            </span>
          </li>
        ))}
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
  return (
    <span
      className={cn(
        'rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider ring-1 ring-inset',
        status === 'PENDING' && 'bg-blue-500/10 text-blue-300 ring-blue-500/30',
        status === 'ACCEPTED' && 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30',
        status === 'REJECTED' && 'bg-red-500/10 text-red-300 ring-red-500/30',
        status === 'CANCELLED' && 'bg-slate-500/10 text-slate-400 ring-slate-500/30',
      )}
    >
      {status}
    </span>
  );
}
