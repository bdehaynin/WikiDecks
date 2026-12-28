'use client';

/**
 * components/achievements-view.tsx
 * ---------------------------------------------------------------------------
 * The achievements on the Rewards page: one list, what can be claimed first,
 * then the closest goals. It opens on a few; the rest, and those done, come
 * with "Show all". Tiered series show one row, their next tier
 * (`lib/achievement-board.ts`). Loading and claiming live in
 * `rewards-shell.tsx`.
 */

import { useMemo, useState, type ReactNode } from 'react';

import type { AchievementEntry } from '@/lib/api-client';
import { boardCards, groupCards, type BoardCard } from '@/lib/achievement-board';
import { ACHIEVEMENT_CATEGORIES, type AchievementCategory } from '@/lib/achievements';
import { cn } from '@/lib/cn';

import { LoadError } from './load-error';
import { RewardBurst } from './reward-burst';
import { REWARD_LIST, RewardRow } from './reward-row';
import { useRewards } from './rewards-shell';

const CATEGORY_SHORT: Record<AchievementCategory, string> = {
  collection: 'Collection',
  trading: 'Trading',
  battles: 'Battles',
  auctions: 'Auctions',
  wealth: 'Wealth',
  guild: 'Guilds',
};

/** Rows shown before "Show all". Everything ready to claim always shows. */
const FIRST_ROWS = 6;

type Filter = 'all' | AchievementCategory;

export function AchievementsView() {
  const { entries, loadError, reload, summary, claiming, busy, burst, claim } = useRewards();
  const [filter, setFilter] = useState<Filter>('all');
  const [showAll, setShowAll] = useState(false);

  const categories = useMemo(() => {
    const list = entries ?? [];
    return ACHIEVEMENT_CATEGORIES.filter(({ id }) => list.some((e) => e.category === id)).map(
      ({ id }) => ({
        id,
        ready: list.filter((e) => e.category === id && e.unlocked && !e.claimed).length,
      }),
    );
  }, [entries]);

  const { cards, readyCount } = useMemo(() => {
    const visible = (entries ?? []).filter(
      (entry) => filter === 'all' || entry.category === filter,
    );
    const { ready, progress, todo, done } = groupCards(boardCards(visible));
    return { cards: [...ready, ...progress, ...todo, ...done], readyCount: ready.length };
  }, [entries, filter]);

  if (entries === null) {
    return loadError ? <LoadError message={loadError} onRetry={reload} /> : null;
  }

  // An even count, or the two columns of a PC end on a hole.
  const firstRows = Math.max(FIRST_ROWS, readyCount + (readyCount % 2));
  const shown = showAll ? cards : cards.slice(0, firstRows);

  return (
    <section className="panel px-5 pb-2 pt-4" aria-labelledby="achievements-title">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="achievements-title" className="text-lg font-semibold text-ink">
          Achievements
        </h2>
        <span className="text-xs tabular-nums text-ink-muted">
          {summary.claimed} of {summary.total}
        </span>
      </div>
      {/* They wrap: in a row that scrolls sideways, the box cuts the chips' outlines. */}
      <div className="flex flex-wrap gap-2 py-3" role="group" aria-label="Category">
        <FilterChip active={filter === 'all'} onClick={() => setFilter('all')}>
          All
        </FilterChip>
        {categories.map(({ id, ready }) => (
          <FilterChip key={id} active={filter === id} onClick={() => setFilter(id)}>
            {CATEGORY_SHORT[id]}
            {ready > 0 ? (
              <span
                className="rounded-full bg-amber-400 px-1.5 text-[10px] font-bold leading-4 text-amber-950"
                aria-label={`${ready} ready`}
              >
                {ready}
              </span>
            ) : null}
          </FilterChip>
        ))}
      </div>
      <ul className={REWARD_LIST}>
        {shown.map((card) => (
          <AchievementRow
            key={card.entry.code}
            card={card}
            claiming={claiming === card.entry.code}
            busy={busy}
            onClaim={() => void claim(card.entry.code)}
          >
            {burst?.code === card.entry.code ? (
              <RewardBurst key={burst.key} amount={burst.amount} />
            ) : null}
          </AchievementRow>
        ))}
      </ul>
      {showAll || cards.length > shown.length ? (
        <button
          type="button"
          onClick={() => setShowAll((open) => !open)}
          aria-expanded={showAll}
          className="w-full border-t border-surface-border py-3 text-sm font-medium text-ink-accent hover:underline"
        >
          {showAll ? 'Show less' : `Show all ${cards.length}`}
        </button>
      ) : null}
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
        'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset transition-colors max-xl:py-2.5',
        active
          ? 'bg-ink text-[var(--panel-solid)] ring-transparent'
          : 'bg-surface-sunken text-ink-secondary ring-surface-border hover:text-ink',
      )}
    >
      {children}
    </button>
  );
}

function AchievementRow({
  card: { entry, status },
  claiming,
  busy,
  onClaim,
  children,
}: {
  card: BoardCard<AchievementEntry>;
  claiming: boolean;
  busy: boolean;
  onClaim: () => void;
  children?: ReactNode;
}) {
  return (
    <RewardRow
      title={entry.name}
      hint={
        <>
          {entry.description}
          {entry.detail && entry.progress > 0 && status !== 'done' ? ` ${entry.detail}` : null}
        </>
      }
      coins={entry.rewardWB}
      progress={entry.progress}
      goal={entry.target}
      status={status === 'done' ? 'claimed' : status === 'ready' ? 'ready' : 'open'}
      href={entry.href}
      claimOrigin={`achievement:${entry.code}`}
      claiming={claiming}
      disabled={busy}
      onClaim={onClaim}
    >
      {children}
    </RewardRow>
  );
}
