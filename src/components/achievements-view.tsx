'use client';

/**
 * components/achievements-view.tsx
 * ---------------------------------------------------------------------------
 * The Achievements tab of Rewards: a summary, then achievements by what the
 * player can do with them (ready, in progress, not started, done), filtered
 * by category. Tiered series show one card, their next tier
 * (`lib/achievement-board.ts`). Loading and claiming live in
 * `rewards-shell.tsx`.
 */

import { useMemo, useState, type ComponentType, type ReactNode } from 'react';
import Link from 'next/link';
import {
  ArrowLeftRight,
  ArrowRight,
  Award,
  Check,
  ChevronDown,
  Coins,
  Gavel,
  Layers,
  Loader2,
  Swords,
  Users,
} from 'lucide-react';

import type { AchievementEntry } from '@/lib/api-client';
import { boardCards, groupCards, type BoardCard, type BoardSummary } from '@/lib/achievement-board';
import { ACHIEVEMENT_CATEGORIES, type AchievementCategory } from '@/lib/achievements';
import { cn } from '@/lib/cn';
import { formatNumber, formatWikicoins } from '@/lib/format';

import { LoadError } from './load-error';
import { PanelLoading } from './page-loading';
import { RewardBurst } from './reward-burst';
import { useRewards, type Burst } from './rewards-shell';
import { WikicoinIcon } from './wikicoin-icon';

const CATEGORY_ICON: Record<AchievementCategory, ComponentType<{ className?: string }>> = {
  collection: Layers,
  trading: ArrowLeftRight,
  battles: Swords,
  auctions: Gavel,
  wealth: Coins,
  guild: Users,
};

const CATEGORY_SHORT: Record<AchievementCategory, string> = {
  collection: 'Collection',
  trading: 'Trading',
  battles: 'Battles',
  auctions: 'Auctions',
  wealth: 'Wealth',
  guild: 'Guilds',
};

type Filter = 'all' | AchievementCategory;

export function AchievementsView() {
  const { entries, loadError, reload, summary, claiming, busy, burst, claim } = useRewards();
  const [filter, setFilter] = useState<Filter>('all');

  const categories = useMemo(() => {
    const list = entries ?? [];
    const present = ACHIEVEMENT_CATEGORIES.filter(({ id }) => list.some((e) => e.category === id));
    return present.map(({ id }) => ({
      id,
      label: CATEGORY_SHORT[id],
      ready: list.filter((e) => e.category === id && e.unlocked && !e.claimed).length,
    }));
  }, [entries]);

  const groups = useMemo(() => {
    const list = entries ?? [];
    const visible = list.filter((entry) => filter === 'all' || entry.category === filter);
    return groupCards(boardCards(visible));
  }, [entries, filter]);

  if (entries === null) {
    return loadError ? <LoadError message={loadError} onRetry={reload} /> : <PanelLoading />;
  }

  const done = groups.done;

  return (
    <div className="space-y-6">
      <SummaryCard summary={summary} />

      <section aria-label="Achievements" className="space-y-4">
        {/* On phones the chips stay under the sticky top bar while the list scrolls. */}
        <div
          className="sticky top-[calc(max(0.75rem,env(safe-area-inset-top,0px))+2.8125rem)] z-30 -mx-4 flex gap-2 overflow-x-auto bg-[var(--panel)] px-4 py-2 backdrop-blur-md sm:mx-0 sm:rounded-full sm:px-2 sm:ring-1 sm:ring-surface-border xl:static xl:rounded-none xl:bg-transparent xl:px-0 xl:pb-1 xl:pt-0 xl:ring-0 xl:backdrop-blur-none"
          role="group"
          aria-label="Category"
        >
          <FilterChip active={filter === 'all'} onClick={() => setFilter('all')}>
            All
          </FilterChip>
          {categories.map((category) => {
            const Icon = CATEGORY_ICON[category.id];
            return (
              <FilterChip
                key={category.id}
                active={filter === category.id}
                onClick={() => setFilter(category.id)}
              >
                <Icon className="h-3.5 w-3.5" />
                {category.label}
                {category.ready > 0 ? (
                  <span
                    className="ml-0.5 rounded-full bg-amber-400 px-1.5 text-[10px] font-bold leading-4 text-amber-950"
                    aria-label={`${category.ready} ready`}
                  >
                    {category.ready}
                  </span>
                ) : null}
              </FilterChip>
            );
          })}
        </div>

        <CardGroup
          title="Ready to claim"
          cards={groups.ready}
          claiming={claiming}
          busy={busy}
          burst={burst}
          onClaim={(code) => void claim(code)}
        />
        <CardGroup
          title="In progress"
          cards={groups.progress}
          claiming={claiming}
          busy={busy}
          burst={burst}
          onClaim={(code) => void claim(code)}
        />
        <CardGroup
          title="Not started yet"
          cards={groups.todo}
          claiming={claiming}
          busy={busy}
          burst={burst}
          onClaim={(code) => void claim(code)}
        />
        {done.length > 0 ? (
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-ink-muted hover:text-ink">
              <ChevronDown
                className="h-4 w-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                aria-hidden
              />
              Done ({done.length})
            </summary>
            <ul className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
              {done.map((card) => (
                <AchievementCard
                  key={card.entry.code}
                  card={card}
                  claiming={false}
                  busy={busy}
                  burst={null}
                  onClaim={() => undefined}
                />
              ))}
            </ul>
          </details>
        ) : null}
      </section>
    </div>
  );
}

function SummaryCard({ summary }: { summary: BoardSummary<AchievementEntry> }) {
  const percent = summary.total > 0 ? Math.round((summary.claimed / summary.total) * 100) : 0;
  return (
    <section className="panel grid gap-4 p-5 sm:grid-cols-[1fr_auto]" aria-label="Your progress">
      <div className="space-y-2">
        <p className="text-sm text-ink-secondary">
          <span className="text-2xl font-bold tabular-nums text-ink">{summary.claimed}</span>
          {` of ${summary.total} achievements`}
        </p>
        <div
          className="h-2 overflow-hidden rounded-full bg-surface-sunken"
          role="progressbar"
          aria-label="Achievements claimed"
          aria-valuemin={0}
          aria-valuemax={summary.total}
          aria-valuenow={summary.claimed}
        >
          <div className="h-full rounded-full bg-amber-400" style={{ width: `${percent}%` }} />
        </div>
        {summary.next ? (
          <p className="text-xs text-ink-muted">
            Closest goal: <span className="font-medium text-ink">{summary.next.name}</span>
            {summary.next.target !== null && summary.next.target > 1
              ? `, ${formatNumber(summary.next.progress)} of ${formatNumber(summary.next.target)}`
              : null}
          </p>
        ) : null}
      </div>
      <div className="flex items-center gap-2 self-center sm:flex-col sm:items-end sm:gap-0">
        <span className="inline-flex items-center gap-1.5 text-xl font-bold tabular-nums text-amber-700 dark:text-amber-300">
          <WikicoinIcon className="h-5 w-5" />
          {formatNumber(summary.earnedWB)}
        </span>
        <span className="text-xs text-ink-muted">WikiCoins earned</span>
      </div>
    </section>
  );
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ring-1 transition-colors max-xl:py-2.5',
        active
          ? 'bg-ink text-[var(--panel-solid)] ring-transparent'
          : 'bg-surface-sunken text-ink-secondary ring-surface-border hover:text-ink',
      )}
    >
      {children}
    </button>
  );
}

function CardGroup({
  title,
  cards,
  claiming,
  busy,
  burst,
  onClaim,
}: {
  title: string;
  cards: BoardCard<AchievementEntry>[];
  claiming: string | null;
  busy: boolean;
  burst: Burst;
  onClaim: (code: string) => void;
}) {
  if (cards.length === 0) return null;
  return (
    <div className="space-y-3">
      <h2 className="text-sm font-semibold text-ink-muted">
        {title} <span className="font-normal tabular-nums">({cards.length})</span>
      </h2>
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {cards.map((card) => (
          <AchievementCard
            key={card.entry.code}
            card={card}
            claiming={claiming === card.entry.code}
            busy={busy}
            burst={burst}
            onClaim={() => onClaim(card.entry.code)}
          />
        ))}
      </ul>
    </div>
  );
}

function AchievementCard({
  card,
  claiming,
  busy,
  burst,
  onClaim,
}: {
  card: BoardCard<AchievementEntry>;
  claiming: boolean;
  busy: boolean;
  burst: Burst;
  onClaim: () => void;
}) {
  const { entry, status, tier, moreReady } = card;
  const CategoryIcon = CATEGORY_ICON[entry.category as AchievementCategory] ?? Award;
  const showBar = entry.target !== null && entry.target > 1 && status !== 'done';
  // Once reached, a goal stays reached: cards sold since then don't count down.
  const shownProgress =
    entry.target === null
      ? 0
      : status === 'ready'
        ? entry.target
        : Math.min(entry.progress, entry.target);
  const progressText =
    entry.target === null
      ? null
      : `${formatNumber(shownProgress)} of ${formatNumber(entry.target)}`;

  const goLink = (
    <Link
      href={entry.href}
      className="tap-area relative inline-flex items-center gap-1 text-xs font-medium text-ink-accent hover:underline"
      aria-label={`Go: ${entry.name}`}
    >
      Go
      <ArrowRight className="h-3.5 w-3.5" aria-hidden />
    </Link>
  );

  return (
    <li
      className={cn(
        'relative flex flex-col gap-3 rounded-xl p-4 ring-1',
        status === 'ready'
          ? 'bg-amber-50 ring-amber-400/40 dark:bg-amber-400/10'
          : 'bg-surface-sunken ring-surface-border',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          {/* The family's own icon in every state (packs, battles, trades...), so a
              wall of unlocked goals does not read as the same ribbon over and over;
              the state shows in the colour and a small check once claimed. */}
          <span
            className={cn(
              'relative mt-0.5 shrink-0 rounded-lg p-2',
              status === 'ready'
                ? 'bg-amber-400 text-amber-950'
                : status === 'done'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-[var(--panel-solid)] text-ink-secondary ring-1 ring-surface-border',
            )}
          >
            <CategoryIcon className="h-4 w-4" />
            {status === 'done' ? (
              <span className="absolute -bottom-1 -right-1 grid h-4 w-4 place-items-center rounded-full bg-emerald-500 text-white ring-2 ring-surface-sunken">
                <Check className="h-2.5 w-2.5" aria-hidden strokeWidth={3} />
              </span>
            ) : null}
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-ink">{entry.name}</h3>
            <p className="mt-0.5 text-xs text-ink-secondary">{entry.description}</p>
            {tier && tier.count > 1 ? <TierPips tier={tier} /> : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <span className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-300">
            <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />+{formatNumber(entry.rewardWB)}
          </span>
          {status !== 'ready' && status !== 'done' && !showBar ? goLink : null}
        </div>
      </div>

      {showBar && entry.target !== null ? (
        <div>
          <div
            className="h-2 overflow-hidden rounded-full bg-[var(--panel-solid)]"
            role="progressbar"
            aria-valuenow={entry.percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`${entry.name} progress`}
          >
            <div
              className={cn(
                'h-full rounded-full transition-[width] duration-700 motion-reduce:transition-none',
                status === 'ready' ? 'bg-amber-400' : 'bg-blue-500',
              )}
              style={{ width: `${entry.percent}%` }}
            />
          </div>
        </div>
      ) : null}

      {entry.detail && status !== 'done' ? (
        <p className="text-xs text-ink-muted">{entry.detail}</p>
      ) : null}

      <div
        className={cn(
          'relative mt-auto flex flex-wrap items-center justify-between gap-2',
          // Nothing to say under the title: Go stands beside it instead.
          status !== 'ready' && status !== 'done' && !showBar && 'hidden',
        )}
      >
        {status === 'ready' ? (
          <>
            <span className="text-xs font-medium text-amber-800 dark:text-amber-200">
              {moreReady > 0
                ? `Unlocked, and ${moreReady} more tier${moreReady === 1 ? '' : 's'} ready`
                : showBar
                  ? progressText
                  : 'Unlocked'}
            </span>
            <button
              type="button"
              data-claim-origin={`achievement:${entry.code}`}
              onClick={onClaim}
              disabled={busy}
              className="btn-primary !px-3 !py-1.5 text-xs"
              aria-label={`Claim ${entry.name}, +${formatWikicoins(entry.rewardWB)}`}
            >
              {claiming ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
              {claiming ? 'Claiming…' : 'Claim'}
            </button>
          </>
        ) : status === 'done' ? (
          <span className="flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <Check className="h-3.5 w-3.5" aria-hidden /> Claimed
          </span>
        ) : (
          <>
            <span className="text-xs tabular-nums text-ink-secondary">
              {showBar ? progressText : null}
            </span>
            {showBar ? goLink : null}
          </>
        )}
        {burst && burst.code === entry.code ? (
          <RewardBurst key={burst.key} amount={burst.amount} />
        ) : null}
      </div>
    </li>
  );
}

function TierPips({ tier }: { tier: { index: number; count: number; claimed: number } }) {
  return (
    <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-ink-muted">
      <span className="flex gap-0.5" aria-hidden>
        {Array.from({ length: tier.count }, (_, index) => (
          <span
            key={index}
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              index < tier.claimed
                ? 'bg-amber-400'
                : index === tier.index
                  ? 'bg-blue-500'
                  : 'bg-surface-border',
            )}
          />
        ))}
      </span>
      Tier {tier.index + 1} of {tier.count}
    </p>
  );
}
