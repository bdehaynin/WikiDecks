'use client';

import { useState } from 'react';

import { formatCompact, formatNumber, formatWikicoins } from '@/lib/format';

export interface PriceHistoryPoint {
  price: number;
  soldAt: string;
}

const W = 320;
const H = 150;
const PAD = { top: 12, right: 52, bottom: 24, left: 40 };
const PLOT_W = W - PAD.left - PAD.right;
const PLOT_H = H - PAD.top - PAD.bottom;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Smallest 1/2/5 × 10^k at or above `value`, so the top tick is a clean number. */
export function niceCeiling(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 5, 10].find((m) => m * power >= value) ?? 10;
  return step * power;
}

function tickLabel(value: number, top: number): string {
  // One style per axis: in full below 10,000, compact once the axis reaches it.
  return top >= 10_000 ? formatCompact(value) : formatNumber(value);
}

function shortDate(iso: string | number): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/**
 * Sale prices over the trailing window: one dot per completed sale, joined in
 * time order, with the window average as a labelled reference line. Every
 * dot is focusable and shows its price and date; the caller keeps a full
 * list of sales as the table view.
 */
export function PriceHistoryChart({
  points,
  average,
  windowDays,
  now = Date.now(),
}: {
  points: readonly PriceHistoryPoint[];
  average: number;
  windowDays: number;
  now?: number;
}) {
  const [active, setActive] = useState<number | null>(null);
  const start = now - windowDays * DAY_MS;
  const sales = [...points]
    .map((point) => ({ ...point, at: new Date(point.soldAt).getTime() }))
    .filter((point) => Number.isFinite(point.at))
    .sort((a, b) => a.at - b.at);
  const top = niceCeiling(Math.max(average, ...sales.map((sale) => sale.price)));
  const x = (at: number) =>
    PAD.left + (Math.min(Math.max(at - start, 0), now - start) / (now - start)) * PLOT_W;
  const y = (price: number) => PAD.top + PLOT_H - (price / top) * PLOT_H;
  const placed = sales.map((sale) => ({ ...sale, cx: x(sale.at), cy: y(sale.price) }));
  const line = placed
    .map((p, i) => `${i ? 'L' : 'M'}${p.cx.toFixed(1)} ${p.cy.toFixed(1)}`)
    .join(' ');
  const shown = active === null ? null : placed[active];

  return (
    <figure className="relative" aria-label={`Sale prices over the last ${windowDays} days`}>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full overflow-visible">
        {[0, top / 2, top].map((tick) => (
          <g key={tick}>
            <line
              x1={PAD.left}
              x2={PAD.left + PLOT_W}
              y1={y(tick)}
              y2={y(tick)}
              stroke="var(--border2)"
              strokeWidth={1}
            />
            <text
              x={PAD.left - 6}
              y={y(tick)}
              textAnchor="end"
              dominantBaseline="middle"
              fontSize={10}
              fill="var(--muted)"
              className="tabular-nums"
            >
              {tickLabel(tick, top)}
            </text>
          </g>
        ))}
        <text x={PAD.left} y={H - 6} fontSize={10} fill="var(--muted)">
          {shortDate(start)}
        </text>
        <text x={PAD.left + PLOT_W} y={H - 6} textAnchor="end" fontSize={10} fill="var(--muted)">
          Today
        </text>

        {/* Window average: a labelled reference, not a series. */}
        <line
          x1={PAD.left}
          x2={PAD.left + PLOT_W}
          y1={y(average)}
          y2={y(average)}
          stroke="var(--muted)"
          strokeWidth={1}
        />
        <text
          x={PAD.left + PLOT_W + 6}
          y={y(average)}
          dominantBaseline="middle"
          fontSize={10}
          fill="var(--muted)"
        >
          avg {tickLabel(average, top)}
        </text>

        <g className="text-blue-600 dark:text-blue-500">
          {placed.length > 1 ? (
            <path
              d={line}
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ) : null}
          {placed.map((p, i) => (
            <circle
              key={`${p.soldAt}-${i}`}
              cx={p.cx}
              cy={p.cy}
              r={active === i ? 5.5 : 4}
              fill="currentColor"
              stroke="var(--well)"
              strokeWidth={2}
            />
          ))}
        </g>

        {/* Hit targets: bigger than the dots, focusable for keyboard readers. */}
        {placed.map((p, i) => (
          <circle
            key={`hit-${p.soldAt}-${i}`}
            cx={p.cx}
            cy={p.cy}
            r={12}
            fill="transparent"
            tabIndex={0}
            role="button"
            aria-label={`${formatWikicoins(p.price)} on ${shortDate(p.at)}`}
            className="cursor-default outline-none focus-visible:stroke-blue-400"
            strokeWidth={2}
            onPointerEnter={() => setActive(i)}
            onPointerLeave={() => setActive((current) => (current === i ? null : current))}
            onFocus={() => setActive(i)}
            onBlur={() => setActive((current) => (current === i ? null : current))}
          />
        ))}
      </svg>
      {shown ? (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs shadow-lg ring-1 ring-white/10"
          style={{
            left: `${(shown.cx / W) * 100}%`,
            top: `calc(${(shown.cy / H) * 100}% - 10px)`,
          }}
        >
          <span className="block font-semibold tabular-nums text-white">
            {formatWikicoins(shown.price)}
          </span>
          <span className="block text-slate-300">{shortDate(shown.at)}</span>
        </div>
      ) : null}
    </figure>
  );
}
