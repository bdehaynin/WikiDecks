/**
 * components/showcase-arrangement.tsx
 * ---------------------------------------------------------------------------
 * Draws a gallery's places in its layout. What stands in a place (a card, an
 * empty place, nothing) is the caller's: `renderPlace` returns null for a place
 * a visitor should not see, and the layout keeps its room where it matters.
 *
 * Sizes follow the gallery's own width (`cqw`), not the window's, because the
 * sidebar takes a different share of each screen.
 */

import type { CSSProperties, ReactNode } from 'react';
import { ArrowRight, CornerDownLeft } from 'lucide-react';

import { cn } from '@/lib/cn';
import {
  cycleArrows,
  cycleHeight,
  cyclePoints,
  type ShowcaseLayoutId,
} from '@/lib/showcase-layouts';

interface ArrangementProps {
  count: number;
  renderPlace: (place: number) => ReactNode;
}

const ARROW = 'pointer-events-none text-emerald-300';

function places(count: number): number[] {
  return Array.from({ length: count }, (_, i) => i);
}

/** A place that keeps its room when a visitor finds nothing in it. */
function Place({
  children,
  className,
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <li
      className={cn('relative min-w-0', className)}
      style={style}
      aria-hidden={children ? undefined : true}
    >
      {children}
    </li>
  );
}

function Classic({ count, renderPlace }: ArrangementProps) {
  return (
    <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {places(count).map((place) => {
        const content = renderPlace(place);
        return content ? <Place key={place}>{content}</Place> : null;
      })}
    </ul>
  );
}

/** First in the middle, second on the left, third on the right. */
const PODIUM = [
  {
    place: 'order-2 w-[34%] max-w-[210px]',
    step: 'h-16 from-amber-300 to-amber-500 text-amber-950',
  },
  {
    place: 'order-1 w-[30%] max-w-[180px]',
    step: 'h-11 from-slate-200 to-slate-400 text-slate-900',
  },
  {
    place: 'order-3 w-[30%] max-w-[180px]',
    step: 'h-7 from-orange-300 to-orange-600 text-orange-950',
  },
];

function Podium({ renderPlace }: ArrangementProps) {
  return (
    <ul className="flex items-end justify-center gap-[2%]">
      {PODIUM.map((spot, place) => {
        const content = renderPlace(place);
        return (
          <Place key={place} className={spot.place}>
            {content}
            <span
              aria-hidden
              className={cn(
                'mt-2 grid place-items-center rounded-t-lg bg-gradient-to-b text-lg font-extrabold',
                spot.step,
              )}
            >
              {place + 1}
            </span>
          </Place>
        );
      })}
    </ul>
  );
}

function Fan({ count, renderPlace }: ArrangementProps) {
  const middle = (count - 1) / 2;
  // The outer cards lean out, so they need a little more than their own width.
  const width = `min(${(102 / (1.6 + (count - 1) * 0.58)).toFixed(1)}cqw, 210px)`;
  return (
    <ul className="flex justify-center pb-[7cqw] pt-2 sm:pb-16">
      {places(count).map((place) => {
        const away = place - middle;
        return (
          <Place
            key={place}
            className="origin-bottom focus-within:z-20 hover:z-20"
            style={{
              width,
              flex: 'none',
              marginLeft: place ? `calc(${width} * -0.42)` : undefined,
              transform: `translateY(${away * away * 3}%) rotate(${away * 6}deg)`,
            }}
          >
            {renderPlace(place)}
          </Place>
        );
      })}
    </ul>
  );
}

function Spotlight({ count, renderPlace }: ArrangementProps) {
  const columns = Math.min(3, Math.max(1, Math.ceil((count - 1) / 2)));
  return (
    <ul className="flex flex-wrap items-center justify-center gap-3 md:mx-auto md:grid md:w-fit md:grid-flow-row md:gap-x-4">
      {places(count).map((place) => (
        <Place
          key={place}
          className={
            place === 0
              ? // The star keeps a line of its own on a phone.
                'mx-[20cqw] w-[56cqw] md:row-span-2 md:mx-0 md:w-[270px]'
              : 'w-[28cqw] max-w-[150px] md:w-[130px]'
          }
          style={
            place === 0
              ? undefined
              : {
                  gridColumn: 2 + ((place - 1) % columns),
                  gridRow: 1 + Math.floor((place - 1) / columns),
                }
          }
        >
          {renderPlace(place)}
        </Place>
      ))}
    </ul>
  );
}

function Grid({ count, renderPlace }: ArrangementProps) {
  return (
    <ul className="flex flex-wrap justify-center gap-2 sm:gap-3">
      {places(count).map((place) => (
        <Place
          key={place}
          className="w-[calc((100%-1rem)/3)] sm:w-[calc((100%-2.25rem)/4)] lg:w-[calc((100%-3.75rem)/6)]"
        >
          {renderPlace(place)}
        </Place>
      ))}
    </ul>
  );
}

/** Three forwards, three midfielders, four defenders, the goalkeeper: first of eight half-columns. */
const ELEVEN_COLUMNS = [2, 4, 6, 2, 4, 6, 1, 3, 5, 7, 4];

function StartingEleven({ renderPlace }: ArrangementProps) {
  return (
    <div className="relative mx-auto max-w-[620px] overflow-hidden rounded-xl bg-[repeating-linear-gradient(180deg,#166534_0_12.5%,#15803d_12.5%_25%)] px-2 py-3 ring-1 ring-inset ring-white/40 sm:px-6 sm:py-5">
      <div aria-hidden className="absolute inset-2 rounded border-2 border-white/35">
        <span className="absolute left-1/2 top-0 aspect-square w-[34%] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/35" />
        <span className="absolute bottom-0 left-1/2 h-[24%] w-1/2 -translate-x-1/2 border-2 border-b-0 border-white/35" />
      </div>
      <ul className="relative grid grid-cols-8 gap-x-2 gap-y-3 sm:gap-x-5 sm:gap-y-4">
        {ELEVEN_COLUMNS.map((column, place) => (
          <Place key={place} style={{ gridColumn: `${column} / span 2` }}>
            {renderPlace(place)}
          </Place>
        ))}
      </ul>
    </div>
  );
}

/** Rows of one, two and three: first of six half-columns. */
const PYRAMID_COLUMNS = [3, 2, 4, 1, 3, 5];

function Pyramid({ renderPlace }: ArrangementProps) {
  return (
    <ul className="mx-auto grid max-w-[480px] grid-cols-6 gap-2 sm:gap-3">
      {PYRAMID_COLUMNS.map((column, place) => (
        <Place key={place} style={{ gridColumn: `${column} / span 2` }}>
          {renderPlace(place)}
        </Place>
      ))}
    </ul>
  );
}

/** Down the page with cards on both sides of the line; one row on a computer. */
function Timeline({ count, renderPlace }: ArrangementProps) {
  const dot =
    'absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-emerald-300 ring-4 ring-slate-800';
  return (
    <div className="mx-auto max-w-[420px] [container-type:inline-size] lg:max-w-none">
      <ul className="relative lg:flex lg:justify-center lg:gap-3 lg:pt-8">
        <li
          aria-hidden
          className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 rounded bg-emerald-300/60 lg:inset-x-0 lg:bottom-auto lg:left-0 lg:top-2.5 lg:h-0.5 lg:w-full lg:translate-x-0"
        />
        {places(count).map((place) => (
          <Place
            key={place}
            className={cn(
              'w-[42cqw] lg:ml-0 lg:mt-0 lg:w-auto lg:max-w-[170px] lg:flex-1',
              place % 2 === 1 && 'ml-auto',
              place > 0 && '-mt-[27cqw]',
            )}
          >
            {renderPlace(place)}
            <span
              aria-hidden
              className={cn(
                dot,
                'top-1/2 lg:left-1/2 lg:right-auto lg:top-[-1.32rem] lg:translate-x-[-50%]',
                place % 2 === 0
                  ? 'left-[calc(100%+8cqw)]'
                  : 'right-[calc(100%+8cqw)] translate-x-1/2',
              )}
            />
          </Place>
        ))}
      </ul>
    </div>
  );
}

/** Read like text: three to a line, or all on one line on a computer. */
function Chain({ count, renderPlace }: ArrangementProps) {
  return (
    <ul className="mx-auto grid max-w-[560px] grid-cols-3 gap-x-6 gap-y-8 lg:flex lg:max-w-none lg:justify-center lg:gap-x-12">
      {places(count).map((place) => (
        <Place key={place} className="lg:max-w-[180px] lg:flex-1">
          {renderPlace(place)}
          {place < count - 1 ? (
            <>
              <ArrowRight
                aria-hidden
                strokeWidth={2.5}
                className={cn(
                  ARROW,
                  'absolute left-[calc(100%+2px)] top-1/2 h-5 w-5 -translate-y-1/2 lg:left-[calc(100%+10px)] lg:h-7 lg:w-7',
                  place % 3 === 2 && 'max-lg:hidden',
                )}
              />
              {place % 3 === 2 ? (
                <CornerDownLeft
                  aria-hidden
                  strokeWidth={2.5}
                  className={cn(
                    ARROW,
                    'absolute left-1/2 top-[calc(100%+6px)] h-5 w-5 -translate-x-1/2 lg:hidden',
                  )}
                />
              ) : null}
            </>
          ) : null}
        </Place>
      ))}
    </ul>
  );
}

function Cycle({ count, renderPlace }: ArrangementProps) {
  const left = (x: number) => `calc(50% + var(--rx) * ${x.toFixed(3)})`;
  const top = (y: number) => `calc(var(--w) * 0.7 + var(--ry) * ${y.toFixed(3)})`;
  return (
    <ul
      className="relative [--rx:min(calc(50cqw-var(--w)/2),270px)] [--ry:calc(var(--w)*1.8)]"
      style={
        {
          '--w': count > 4 ? 'min(23cqw, 118px)' : 'min(27cqw, 150px)',
          height: `calc(var(--w) * 1.4 + var(--ry) * ${cycleHeight(count).toFixed(3)})`,
        } as CSSProperties
      }
    >
      {cyclePoints(count).map((point, place) => (
        <Place
          key={place}
          className="absolute w-[var(--w)] -translate-x-1/2 -translate-y-1/2"
          style={{ left: left(point.x), top: top(point.y) }}
        >
          {renderPlace(place)}
        </Place>
      ))}
      {cycleArrows(count).map((arrow, i) => (
        <li
          key={`arrow-${i}`}
          aria-hidden
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: left(arrow.x), top: top(arrow.y) }}
        >
          <ArrowRight
            strokeWidth={2.5}
            className={cn(ARROW, 'h-5 w-5 sm:h-7 sm:w-7')}
            style={{ transform: `rotate(${arrow.angle.toFixed(1)}deg)` }}
          />
        </li>
      ))}
    </ul>
  );
}

const ARRANGEMENTS: Record<ShowcaseLayoutId, (props: ArrangementProps) => ReactNode> = {
  classic: Classic,
  podium: Podium,
  fan: Fan,
  spotlight: Spotlight,
  grid: Grid,
  eleven: StartingEleven,
  timeline: Timeline,
  chain: Chain,
  cycle: Cycle,
  pyramid: Pyramid,
};

export function ShowcaseArrangement({
  layout,
  ...props
}: ArrangementProps & { layout: ShowcaseLayoutId }) {
  const Arrangement = ARRANGEMENTS[layout];
  return (
    <div className="isolate [container-type:inline-size]" data-showcase-layout={layout}>
      <Arrangement {...props} />
    </div>
  );
}

/** Card outlines on a 40 by 28 drawing: x, y, width and an optional lean in degrees. */
const SKETCHES: Record<ShowcaseLayoutId, readonly (readonly [number, number, number, number?])[]> =
  {
    classic: [
      [2, 9, 8],
      [11.5, 9, 8],
      [21, 9, 8],
      [30.5, 9, 8],
    ],
    podium: [
      [15, 2, 10],
      [3, 9, 10],
      [27, 12, 10],
    ],
    fan: [
      [6, 9, 10, -18],
      [15, 6, 10],
      [24, 9, 10, 18],
    ],
    spotlight: [
      [3, 3, 16],
      [22, 3, 7],
      [31, 3, 7],
      [22, 15, 7],
      [31, 15, 7],
    ],
    grid: [
      [7, 3, 7],
      [16.5, 3, 7],
      [26, 3, 7],
      [7, 15, 7],
      [16.5, 15, 7],
      [26, 15, 7],
    ],
    eleven: [
      [9.5, 1, 4],
      [18, 1, 4],
      [26.5, 1, 4],
      [9.5, 8, 4],
      [18, 8, 4],
      [26.5, 8, 4],
      [5, 15, 4],
      [13.5, 15, 4],
      [22.5, 15, 4],
      [31, 15, 4],
      [18, 22, 4],
    ],
    timeline: [
      [3, 11, 7],
      [12, 11, 7],
      [21, 11, 7],
      [30, 11, 7],
    ],
    chain: [
      [2, 8, 8],
      [16, 8, 8],
      [30, 8, 8],
    ],
    cycle: [
      [16.5, 1, 7],
      [28, 9, 7],
      [16.5, 17, 7],
      [5, 9, 7],
    ],
    pyramid: [
      [17.5, 1, 5],
      [13.5, 10, 5],
      [21.5, 10, 5],
      [9.5, 19, 5],
      [17.5, 19, 5],
      [25.5, 19, 5],
    ],
  };

/** Lines that tell the timeline, the chain and the cycle apart from a plain row. */
const SKETCH_LINES: Partial<Record<ShowcaseLayoutId, string>> = {
  timeline: 'M2 6h36M6.500 4v4M15.500 4v4M24.500 4v4M33.500 4v4',
  chain:
    'M11 13.500h4M25 13.500h4M13.500 12l1.500 1.500-1.500 1.500M27.500 12l1.500 1.500-1.500 1.500',
  cycle: 'M25.500 4.500q4 0 5 3M30.500 20.500q-1 3-5 3M14.500 23.500q-4 0-5-3M9.500 7.500q1-3 5-3',
};

/** The small drawing of a layout on its button. */
export function LayoutSketch({ layout }: { layout: ShowcaseLayoutId }) {
  return (
    <svg viewBox="0 0 40 28" className="h-7 w-10" aria-hidden>
      {SKETCHES[layout].map(([x, y, width, lean], i) => (
        <rect
          key={i}
          x={x}
          y={y}
          width={width}
          height={width * 1.35}
          rx={1.2}
          fill="currentColor"
          opacity={layout === 'fan' && i === 1 ? 1 : 0.75}
          transform={lean ? `rotate(${lean} ${x + width / 2} ${y + width * 1.35})` : undefined}
        />
      ))}
      {SKETCH_LINES[layout] ? (
        <path
          d={SKETCH_LINES[layout]}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </svg>
  );
}
