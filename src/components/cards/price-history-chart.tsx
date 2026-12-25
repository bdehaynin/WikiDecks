'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { formatCompact, formatNumber, formatWikicoins } from '@/lib/format';

export interface PriceHistoryPoint {
  price: number;
  soldAt: string;
}

/** Width drawn until the real one is measured. */
const DEFAULT_W = 360;
const H = 176;
const PAD = { top: 14, right: 50, bottom: 24, left: 38 };
/** Above this many sales the dots crowd the line: only the hovered one shows. */
const MAX_DOTS = 14;
const PLOT_H = H - PAD.top - PAD.bottom;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Smallest clean step (1, 1.5, 2, 2.5, 3, 4, 5, 6, 8 × 10^k) at or above
 * `value`: a tidy top tick that still lets the line fill the plot.
 */
export function niceCeiling(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((m) => m * power >= value - 1e-9) ?? 10;
  return step * power;
}

function tickLabel(value: number, top: number): string {
  // One style per axis: in full below 10,000, compact once the axis reaches it.
  return top >= 10_000 ? formatCompact(value) : formatNumber(value);
}

function shortDate(iso: string | number): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

type Placed = { cx: number; cy: number };

/**
 * Monotone cubic path through the points (Fritsch–Carlson), so the curve is
 * smooth but never overshoots above the highest sale or below the lowest.
 */
export function smoothPath(points: readonly Placed[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M${points[0]!.cx} ${points[0]!.cy}`;
  const n = points.length;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    dx.push(points[i + 1]!.cx - points[i]!.cx);
    slope.push(dx[i] === 0 ? 0 : (points[i + 1]!.cy - points[i]!.cy) / dx[i]!);
  }
  const tangent: number[] = [slope[0]!];
  for (let i = 1; i < n - 1; i += 1) {
    tangent.push(slope[i - 1]! * slope[i]! <= 0 ? 0 : (slope[i - 1]! + slope[i]!) / 2);
  }
  tangent.push(slope[n - 2]!);
  const f = (v: number) => v.toFixed(1);
  let d = `M${f(points[0]!.cx)} ${f(points[0]!.cy)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const h = dx[i]! / 3;
    d += ` C${f(a.cx + h)} ${f(a.cy + tangent[i]! * h)} ${f(b.cx - h)} ${f(b.cy - tangent[i + 1]! * h)} ${f(b.cx)} ${f(b.cy)}`;
  }
  return d;
}

/**
 * Sale prices over the trailing window: a smooth line over a soft area, one
 * dot per completed sale, and the window average as a dashed reference line.
 * Hovering anywhere on the plot snaps a crosshair to the nearest sale; every
 * dot is also focusable for keyboard readers. The caller keeps a list of the
 * sales as the table view.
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
  const gradientId = useId().replace(/:/g, '');
  const svgRef = useRef<SVGSVGElement>(null);
  const [active, setActive] = useState<number | null>(null);
  // Drawn at its real width: a chart that is stretched instead gets huge letters
  // and fills the screen on a tablet.
  const [W, setW] = useState(DEFAULT_W);
  const PLOT_W = W - PAD.left - PAD.right;
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.round(entry?.contentRect.width ?? 0);
      if (width > 0) setW(Math.max(width, 240));
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);
  const start = now - windowDays * DAY_MS;
  const sales = [...points]
    .map((point) => ({ ...point, at: new Date(point.soldAt).getTime() }))
    .filter((point) => Number.isFinite(point.at))
    .sort((a, b) => a.at - b.at);
  const top = niceCeiling(Math.max(average, ...sales.map((sale) => sale.price)) * 1.08);
  const x = (at: number) =>
    PAD.left + (Math.min(Math.max(at - start, 0), now - start) / (now - start)) * PLOT_W;
  const y = (price: number) => PAD.top + PLOT_H - (price / top) * PLOT_H;
  const placed = sales.map((sale) => ({ ...sale, cx: x(sale.at), cy: y(sale.price) }));
  const line = smoothPath(placed);
  const baseline = PAD.top + PLOT_H;
  const area =
    placed.length > 1
      ? `${line} L${placed[placed.length - 1]!.cx.toFixed(1)} ${baseline} L${placed[0]!.cx.toFixed(1)} ${baseline} Z`
      : '';
  const shown = active === null ? null : placed[active];

  function nearestTo(clientX: number) {
    const svg = svgRef.current;
    if (!svg || placed.length === 0) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0) return;
    const px = ((clientX - rect.left) / rect.width) * W;
    let best = 0;
    for (let i = 1; i < placed.length; i += 1) {
      if (Math.abs(placed[i]!.cx - px) < Math.abs(placed[best]!.cx - px)) best = i;
    }
    setActive(best);
  }

  return (
    <figure className="relative" aria-label={`Sale prices over the last ${windowDays} days`}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full touch-pan-y overflow-visible text-sky-500 dark:text-sky-400"
        onPointerMove={(event) => nearestTo(event.clientX)}
        onPointerDown={(event) => nearestTo(event.clientX)}
        // A finger leaves as soon as it lifts: keep the price it asked for on screen.
        onPointerLeave={(event) => {
          if (event.pointerType !== 'touch') setActive(null);
        }}
        onPointerCancel={() => setActive(null)}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity={0.28} />
            <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
          </linearGradient>
        </defs>

        {[0, top / 2, top].map((tick) => (
          <g key={tick}>
            <line
              x1={PAD.left}
              x2={PAD.left + PLOT_W}
              y1={y(tick)}
              y2={y(tick)}
              stroke="var(--border2)"
              strokeWidth={1}
              strokeDasharray={tick === 0 ? undefined : '2 4'}
            />
            <text
              x={PAD.left - 8}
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

        <g>
          {area ? <path d={area} fill={`url(#${gradientId})`} /> : null}

          {/* Window average: a labelled dashed reference, not a series. */}
          <line
            x1={PAD.left}
            x2={PAD.left + PLOT_W}
            y1={y(average)}
            y2={y(average)}
            stroke="var(--muted)"
            strokeWidth={1}
            strokeDasharray="4 4"
            opacity={0.8}
          />
          <g transform={`translate(${PAD.left + PLOT_W + 4} ${y(average) - 7})`}>
            <rect width={44} height={14} rx={7} fill="var(--surface)" stroke="var(--border2)" />
            <text
              x={22}
              y={7}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={9}
              fontWeight={600}
              fill="var(--muted)"
              className="tabular-nums"
            >
              avg {tickLabel(average, top)}
            </text>
          </g>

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

          {shown ? (
            <line
              x1={shown.cx}
              x2={shown.cx}
              y1={PAD.top}
              y2={baseline}
              stroke="currentColor"
              strokeWidth={1}
              opacity={0.45}
            />
          ) : null}

          {placed.map((p, i) =>
            placed.length > MAX_DOTS && active !== i ? null : (
              <circle
                key={`${p.soldAt}-${i}`}
                cx={p.cx}
                cy={p.cy}
                r={active === i ? 5 : 3}
                fill="currentColor"
                stroke="var(--well)"
                strokeWidth={2}
              />
            ),
          )}
        </g>

        {/* Hit targets: bigger than the dots, focusable for keyboard readers. */}
        {placed.map((p, i) => (
          <circle
            key={`hit-${p.soldAt}-${i}`}
            cx={p.cx}
            cy={p.cy}
            r={10}
            fill="transparent"
            tabIndex={0}
            role="button"
            aria-label={`${formatWikicoins(p.price)} on ${shortDate(p.at)}`}
            className="cursor-default outline-none focus-visible:stroke-sky-400"
            strokeWidth={2}
            onFocus={() => setActive(i)}
            onBlur={() => setActive((current) => (current === i ? null : current))}
          />
        ))}
      </svg>
      {shown ? (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg bg-slate-900/95 px-2.5 py-1.5 text-xs shadow-lg ring-1 ring-white/10 backdrop-blur"
          style={{
            left: `${Math.min(Math.max((shown.cx / W) * 100, 12), 88)}%`,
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
