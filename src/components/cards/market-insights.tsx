'use client';

/**
 * components/cards/market-insights.tsx
 * ---------------------------------------------------------------------------
 * The market view for one card, shared by the card inspector's Market tab and
 * the auction page: the average sale price as the headline, this week's move
 * against last week, low / high / sales tiles, the price chart and the most
 * recent sales (the chart's table view).
 */

import { useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';

import { PriceHistoryChart } from '@/components/cards/price-history-chart';
import { WikicoinIcon } from '@/components/wikicoin-icon';
import type { PriceHistory } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';

const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_SHOWN = 5;

/**
 * Percentage change of the average sale price over the last 7 days against
 * the 7 days before. Null when either week had no sales.
 */
export function weeklyChange(
  points: readonly { price: number; soldAt: string }[],
  now = Date.now(),
): number | null {
  const thisWeek: number[] = [];
  const lastWeek: number[] = [];
  for (const point of points) {
    const age = now - new Date(point.soldAt).getTime();
    if (!Number.isFinite(age) || age < 0) continue;
    if (age < 7 * DAY_MS) thisWeek.push(point.price);
    else if (age < 14 * DAY_MS) lastWeek.push(point.price);
  }
  if (thisWeek.length === 0 || lastWeek.length === 0) return null;
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  const before = mean(lastWeek);
  if (before === 0) return null;
  return ((mean(thisWeek) - before) / before) * 100;
}

/** Counts calendar days, like the date beside it: last night's sale is "Yesterday". */
export function relativeDay(iso: string, now = Date.now()): string {
  const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  // Rounded: a day with a clock change lasts 23 or 25 hours.
  const days = Math.round((midnight(now) - midnight(new Date(iso).getTime())) / DAY_MS);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return `${days} days ago`;
}

function longDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function Coins({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 tabular-nums', className)}>
      <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
      {formatNumber(value)}
    </span>
  );
}

function TrendChip({ change }: { change: number | null }) {
  if (change === null) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-surface-sunken px-2 py-0.5 text-[11px] font-medium text-ink-muted ring-1 ring-inset ring-surface-border">
        <Minus className="h-3 w-3" aria-hidden />
        Not enough sales for a weekly trend
      </span>
    );
  }
  const rounded = Math.round(change * 10) / 10;
  const flat = Math.abs(rounded) < 0.5;
  const up = rounded > 0;
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset',
        flat
          ? 'bg-surface-sunken text-ink-muted ring-surface-border'
          : up
            ? 'bg-emerald-500/10 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300'
            : 'bg-rose-500/10 text-rose-700 ring-rose-500/30 dark:text-rose-300',
      )}
    >
      <Icon className="h-3 w-3" aria-hidden />
      {flat ? 'Flat' : `${up ? '+' : '−'}${Math.abs(rounded).toFixed(1)}%`} this week
    </span>
  );
}

function StatTile({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-surface-sunken px-3 py-2 ring-1 ring-inset ring-surface-border">
      <dt className="text-[10px] font-medium uppercase tracking-wider text-ink-muted">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold text-ink">{children}</dd>
    </div>
  );
}

export function MarketInsights({
  history,
  now = Date.now(),
  wide = false,
}: {
  history: PriceHistory;
  now?: number;
  /** Full-width pages: chart and stats on the left, recent sales on the right. */
  wide?: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const { stats, points, windowDays } = history;
  const recent = [...points].sort(
    (a, b) => new Date(b.soldAt).getTime() - new Date(a.soldAt).getTime(),
  );
  const listed = showAll ? recent : recent.slice(0, RECENT_SHOWN);

  return (
    <section
      aria-label={`Market data, last ${windowDays} days`}
      className={cn(
        wide ? 'grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start' : 'space-y-3',
      )}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-[10px] font-medium uppercase tracking-wider text-ink-muted">
              Average sale · {windowDays} days
            </p>
            <p className="mt-0.5 flex items-center gap-1.5 text-2xl font-bold tracking-tight text-ink">
              <WikicoinIcon className="h-5 w-5 text-[12px]" />
              <span className="tabular-nums">{formatNumber(stats.avgSold)}</span>
            </p>
          </div>
          <TrendChip change={weeklyChange(points, now)} />
        </div>

        <dl className="grid grid-cols-3 gap-2">
          <StatTile label="Lowest">
            <Coins value={stats.minSold} />
          </StatTile>
          <StatTile label="Highest">
            <Coins value={stats.maxSold} />
          </StatTile>
          <StatTile label="Sales">
            <span className="tabular-nums">{formatNumber(stats.count)}</span>
          </StatTile>
        </dl>

        <div className="rounded-xl bg-surface-sunken px-2 pb-1 pt-3 ring-1 ring-inset ring-surface-border">
          <PriceHistoryChart
            points={points}
            average={stats.avgSold}
            windowDays={windowDays}
            now={now}
          />
        </div>
      </div>

      <div>
        <h4 className="mb-1.5 text-[10px] font-medium uppercase tracking-wider text-ink-muted">
          Recent sales
        </h4>
        <ul className="divide-y divide-surface-border overflow-hidden rounded-xl ring-1 ring-inset ring-surface-border">
          {listed.map((point, index) => (
            <li
              key={`${point.soldAt}-${point.price}-${index}`}
              className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
            >
              <span className="text-ink-body">
                {longDate(point.soldAt)}
                <span className="ml-2 text-ink-muted">{relativeDay(point.soldAt, now)}</span>
              </span>
              <Coins value={point.price} className="font-semibold text-ink" />
            </li>
          ))}
        </ul>
        {recent.length > RECENT_SHOWN ? (
          <button
            type="button"
            onClick={() => setShowAll((value) => !value)}
            className="mt-1.5 text-[11px] font-medium text-[color:var(--accent-text)] hover:underline"
          >
            {showAll ? 'Show fewer' : `Show all ${formatNumber(recent.length)} sales`}
          </button>
        ) : null}
      </div>
    </section>
  );
}
