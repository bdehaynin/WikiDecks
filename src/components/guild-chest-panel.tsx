'use client';

import { useState } from 'react';
import { Gift, Lock, Sparkles } from 'lucide-react';
import {
  answerLost,
  ApiError,
  errorMessage,
  openGuildChest,
  type GuildHome,
} from '@/lib/api-client';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { formatTimeLeft } from '@/lib/leaderboard-hints';
import { claimOrigin, flyCoins } from './coin-flight';
import { usePlayer } from './player-provider';
import { WikicoinIcon } from './wikicoin-icon';

type Chest = NonNullable<NonNullable<GuildHome['home']>['chest']>;

const TIER_TONE: Record<number, string> = {
  1: 'border-amber-700/40 bg-amber-700/10 text-amber-900 dark:text-amber-200',
  2: 'border-slate-400/50 bg-slate-300/20 text-slate-800 dark:text-slate-100',
  3: 'border-yellow-500/50 bg-yellow-400/15 text-yellow-900 dark:text-yellow-100',
};

function unit(chest: Chest, amount: number) {
  return chest.goal.unit[amount === 1 ? 0 : 1];
}

/**
 * The guild's shared goal for the week: one bar, three chests on it. Every
 * member who helped opens each chest the guild reaches, once.
 */
export function GuildChestPanel({ chest, onOpened }: { chest: Chest; onOpened: () => void }) {
  const { setCoins, refresh: refreshPlayer } = usePlayer();
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [opened, setOpened] = useState<{ name: string; coins: number } | null>(null);
  const share = Math.min(1, chest.progress / Math.max(1, chest.target));

  async function open(tier: number) {
    setBusy(tier);
    setError('');
    const origin = claimOrigin(`guild-chest:${tier}`);
    try {
      const result = await openGuildChest(tier);
      setCoins(result.balance);
      flyCoins(origin);
      setOpened({ name: result.name, coins: result.coins });
      onOpened();
    } catch (e) {
      setError(errorMessage(e, 'Couldn’t open that chest.'));
      // Opened in another tab, or no answer: show the chest as it is now.
      if (answerLost(e) || (e instanceof ApiError && e.status === 409)) {
        onOpened();
        void refreshPlayer();
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="panel space-y-4 p-5" aria-label="Guild chest">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold text-ink">
          <Gift className="h-4 w-4 text-ink-accent" aria-hidden />
          Weekly chest · Together: {chest.goal.label}
        </h3>
        <span className="text-xs text-ink-muted">
          New goal in {formatTimeLeft(chest.resetInMs)}
        </span>
      </div>
      <div>
        <div className="flex justify-between text-sm text-ink-body">
          <span>
            {formatNumber(chest.progress)} / {formatNumber(chest.target)}{' '}
            {unit(chest, chest.target)}
          </span>
          <span>
            You: {formatNumber(chest.contribution)} {unit(chest, chest.contribution)}
          </span>
        </div>
        <div
          className="relative mt-2 h-3 rounded-full bg-surface-sunken"
          role="progressbar"
          aria-label="Guild chest progress"
          aria-valuemin={0}
          aria-valuemax={chest.target}
          aria-valuenow={Math.min(chest.progress, chest.target)}
        >
          <div
            className="h-full rounded-full bg-blue-500 transition-[width] duration-700 motion-reduce:transition-none"
            style={{ width: `${share * 100}%` }}
          />
          {chest.chests.map((c) => (
            <span
              key={c.tier}
              aria-hidden
              className={`absolute top-1/2 h-4 w-1 -translate-y-1/2 rounded ${
                c.reached ? 'bg-ink' : 'bg-ink-muted'
              }`}
              style={{ left: `calc(${(c.needed / Math.max(1, chest.target)) * 100}% - 2px)` }}
            />
          ))}
        </div>
      </div>
      <ul className="grid grid-cols-3 gap-2">
        {chest.chests.map((c) => (
          <li
            key={c.tier}
            className={`flex min-w-0 flex-col gap-2 rounded-xl border p-3 max-sm:gap-1.5 max-sm:p-2.5 ${TIER_TONE[c.tier] ?? ''} ${
              c.reached ? '' : 'opacity-70'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-x-2 max-sm:flex-col max-sm:items-start">
              {/* One word on a phone, so the three boxes stay in line. */}
              <span className="font-semibold">
                {c.name.replace(/ chest$/, '')}
                <span className="max-sm:sr-only"> chest</span>
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums">
                <WikicoinIcon className="h-3.5 w-3.5" />
                {formatNumber(c.coins)}
                <span className="sr-only"> WikiCoins</span>
              </span>
            </div>
            <span className="text-xs">
              At {formatNumber(c.needed)} {unit(chest, c.needed)}
            </span>
            {c.opened ? (
              <span className="text-xs font-medium">Opened</span>
            ) : c.reached && chest.contribution > 0 ? (
              <button
                type="button"
                data-claim-origin={`guild-chest:${c.tier}`}
                className="btn-primary text-sm"
                disabled={busy !== null}
                onClick={() => void open(c.tier)}
              >
                {busy === c.tier ? 'Opening…' : 'Open'}
              </button>
            ) : c.reached ? (
              <span className="text-xs">Help this week to open it</span>
            ) : (
              <span className="flex items-center gap-1 text-xs">
                <Lock className="h-3 w-3" aria-hidden /> Locked
              </span>
            )}
          </li>
        ))}
      </ul>
      {opened ? (
        <p
          role="status"
          className="flex items-center gap-2 text-sm font-medium text-ink motion-safe:animate-reveal-card"
        >
          <Sparkles className="h-4 w-4 text-ink-accent" aria-hidden />
          {opened.name} opened: +{formatWikicoins(opened.coins)}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
      {chest.topHelpers.length ? (
        <p className="text-xs text-ink-muted">
          Top helpers:{' '}
          {chest.topHelpers.map((h) => `${h.username} (${formatNumber(h.amount)})`).join(', ')}
        </p>
      ) : (
        <p className="text-xs text-ink-muted">Nobody has started yet. Be the first to help.</p>
      )}
    </section>
  );
}
