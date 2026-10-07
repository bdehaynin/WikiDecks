'use client';

/**
 * components/trades-view.tsx
 * ---------------------------------------------------------------------------
 * The trade hub: incoming requests, sent offers and settled history, plus a
 * "new trade" flow (username lookup → proposal modal).
 *
 * Every trade card shows both sides — "You give" vs "You receive" — with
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
  Plus,
  Search,
  SendHorizontal,
  X,
} from 'lucide-react';

import {
  errorMessage,
  listTrades,
  lookupPlayer,
  respondTrade,
  type TradeBuckets,
  type TradeView,
} from '@/lib/api-client';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { RarityBadge } from './rarity-badge';
import { TradeProposalModal } from './trade-proposal-modal';
import { useToast } from './toast-provider';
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
              <TradeCard trade={trade} selfId={session.user.id} onChanged={refresh} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="panel flex flex-col items-center gap-3 px-6 py-16 text-center">
          <ArrowLeftRight className="h-9 w-9 text-slate-600" aria-hidden />
          <h2 className="text-lg font-semibold text-white">
            {tab === 'incoming'
              ? 'No incoming requests'
              : tab === 'outgoing'
                ? 'No sent offers'
                : 'No settled trades yet'}
          </h2>
          <p className="max-w-md text-sm text-slate-400">
            {tab === 'history'
              ? 'Accepted, rejected and cancelled trades land here.'
              : 'Propose a swap from a username, or from a guildmate on the roster.'}
          </p>
          {tab !== 'history' ? (
            <button type="button" onClick={() => setShowLookup(true)} className="btn-primary mt-1">
              <Plus className="h-4 w-4" aria-hidden />
              New trade
            </button>
          ) : null}
        </div>
      )}

      {showLookup ? (
        <PlayerLookupModal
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
            notify('Trade proposed — it is waiting on their board.', 'success');
            setTab('outgoing');
            setIsLoading(true);
            void refresh();
          }}
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// One trade proposal
// ---------------------------------------------------------------------------

function TradeCard({
  trade,
  selfId,
  onChanged,
}: {
  trade: TradeView;
  selfId: string;
  onChanged: () => void;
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

  const pending = trade.status === 'PENDING';
  const other = isSender ? trade.receiver.username : trade.sender.username;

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
        <SideColumn title="You give" power={givePower} slots={give} />
        <SideColumn title="You receive" power={receivePower} slots={receive} />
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
                className="btn-primary flex-1"
              >
                {isWorking ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Check className="h-4 w-4" aria-hidden />
                )}
                Accept swap
              </button>
              <button
                type="button"
                onClick={() => void act('REJECT')}
                disabled={isWorking}
                className="btn-ghost flex-1"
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
  power,
  slots,
}: {
  title: string;
  power: number;
  slots: TradeView['offeredCards'];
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

// ---------------------------------------------------------------------------
// Username lookup for new trades
// ---------------------------------------------------------------------------

function PlayerLookupModal({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (player: { id: string; username: string }) => void;
}) {
  const [username, setUsername] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!username.trim()) return;
    setIsSearching(true);
    setFeedback(null);
    try {
      const player = await lookupPlayer(username.trim());
      if (player.isSelf) {
        setFeedback('You cannot trade with yourself.');
        return;
      }
      onPick(player);
    } catch {
      setFeedback('No player with that username.');
    } finally {
      setIsSearching(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Find a player to trade with"
        className="panel w-full max-w-md space-y-4 p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Who do you trade with?</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-surface-raised hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <form onSubmit={submit} className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
              aria-hidden
            />
            <input
              type="text"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="Username…"
              aria-label="Username"
              className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
          <button type="submit" disabled={isSearching} className="btn-primary">
            {isSearching ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Search className="h-4 w-4" aria-hidden />
            )}
            Find
          </button>
        </form>
        {feedback ? (
          <p
            role="alert"
            className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
          >
            {feedback}
          </p>
        ) : null}
      </div>
    </div>
  );
}
