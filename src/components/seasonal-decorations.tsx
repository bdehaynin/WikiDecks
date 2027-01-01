'use client';

/**
 * components/seasonal-decorations.tsx
 * ---------------------------------------------------------------------------
 * Page-wide seasonal decorations, drawn over the app while a season from
 * `lib/seasons.ts` runs and the player has not turned them off in Settings.
 *
 * Holidays: a string of lights along the top edge (under the top bar on
 * phones, see `SeasonalGarland`), snow falling
 * behind the page, and a snowbank along the bottom edge (desktop only: on
 * phones the bottom tab bar sits there).
 * Valentine's: hearts on the same string, and a few rising slowly behind the page.
 * Cherry blossom: flowers along a twig, and petals drifting down behind the page.
 *
 * Kept light on purpose:
 * - every layer is `pointer-events: none` and `aria-hidden`, so it never
 *   blocks a click or reaches a screen reader;
 * - what drifts is one 2D canvas at a capped pixel ratio, with fewer pieces on
 *   small or touch screens, and it stops drawing while the tab is hidden;
 * - the lights twinkle with an opacity animation only (compositor work);
 * - `prefers-reduced-motion` drops what drifts and the twinkle and keeps the
 *   static lights and snowbank;
 * - it sits under the sidebar, top bars and modals (z-30), so nothing in
 *   the chrome is covered.
 *
 * The season is worked out after mount, from the device's local date, so
 * server and client markup match.
 */

import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/cn';
import { activeSeason, SEASONS, type Season, type SeasonId } from '@/lib/seasons';
import { useSeasonalThemeEnabled } from '@/lib/settings';

/** The season running on this device today, or null. Null until mounted. */
export function useActiveSeason(): Season | null {
  const [season, setSeason] = useState<Season | null>(null);
  useEffect(() => {
    // An installed app can stay open for days: look again each time it is brought back.
    // Look-only branch: ?season=valentine or ?season=blossom shows that season now.
    const look = () => {
      const asked = new URLSearchParams(window.location.search).get('season');
      if (asked) window.sessionStorage.setItem('look-season', asked);
      const id = window.sessionStorage.getItem('look-season');
      setSeason(SEASONS.find((one) => one.id === id) ?? activeSeason(new Date()));
    };
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  return season;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  return reduced;
}

/** Whether seasonal decorations should show on this device right now. */
function useSeasonalState(): { season: Season | null; twinkle: boolean } {
  const season = useActiveSeason();
  const [enabled] = useSeasonalThemeEnabled();
  const reducedMotion = usePrefersReducedMotion();
  return { season: enabled ? season : null, twinkle: !reducedMotion };
}

/**
 * The page-wide layer: snow, plus lights and a snowbank along the window
 * edges. `layout="shell"` is the signed-in app frame: there the lights and
 * snowbank start right of the desktop sidebar column (the owner found lights
 * on the panel itself too busy), and on phones the lights hang under the top
 * bar instead of behind it. `layout="full"` is a chromeless page.
 */
export function SeasonalDecorations({ layout = 'full' }: { layout?: 'full' | 'shell' }) {
  const { season, twinkle } = useSeasonalState();

  // Lets page chrome make room (the footer clears the snowbank).
  useEffect(() => {
    if (!season) return;
    document.documentElement.dataset.season = season.id;
    return () => {
      delete document.documentElement.dataset.season;
    };
  }, [season]);

  if (!season) return null;
  const shell = layout === 'shell';
  return (
    <>
      {/* Behind the page: flakes crossing the text read as dust on the screen. */}
      {twinkle ? (
        <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
          <Drift key={season.id} kind={season.id} />
        </div>
      ) : null}
      <div
        aria-hidden
        data-testid={`${season.id === 'holidays' ? 'holiday' : season.id}-decorations`}
        className="pointer-events-none fixed inset-0 z-30 overflow-hidden"
      >
        <Garland
          kind={season.id}
          twinkle={twinkle}
          className={
            shell
              ? 'right-0 top-0 hidden xl:left-[16.5rem] xl:block'
              : 'inset-x-0 top-[env(safe-area-inset-top,0px)]'
          }
        />
        {season.id === 'holidays' ? (
          <Snowbank className={shell ? 'right-0 xl:left-[16.5rem]' : 'inset-x-0'} />
        ) : null}
      </div>
    </>
  );
}

/**
 * A string of lights draped along the edge of a piece of chrome that sits
 * above the page layer (the phone top bar). Render it
 * inside that element, which must be positioned; `className` places it.
 */
export function SeasonalGarland({ className }: { className: string }) {
  const { season, twinkle } = useSeasonalState();
  if (!season) return null;
  return (
    <div aria-hidden className="pointer-events-none">
      <Garland kind={season.id} twinkle={twinkle} className={className} />
    </div>
  );
}

/* ----------------------------------------------------------------- Garland */

/** WikiDecks accents: emerald, sky, amber, rose, violet. */
const BULB_COLORS = ['#34d399', '#38bdf8', '#fbbf24', '#fb7185', '#a78bfa'];
const BULB_SPACING = 56;
/** Wire sag, drawn as one repeating SVG tile so the wire costs one paint. */
const wireTile = (stroke: string, width: number) =>
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${BULB_SPACING}" height="20" viewBox="0 0 ${BULB_SPACING} 20"><path d="M0 2 Q${BULB_SPACING / 2} 18 ${BULB_SPACING} 2" fill="none" stroke="${stroke}" stroke-opacity="0.55" stroke-width="${width}"/></svg>`,
  );
const WIRES: Record<SeasonId, string> = {
  holidays: wireTile('#64748b', 1.5),
  valentine: wireTile('#fb7185', 1.25),
  blossom: wireTile('#92705f', 2),
};

const HEART_COLORS = ['#fb7185', '#f43f5e', '#f9a8d4'];
const BLOSSOM_COLORS = ['#fbcfe8', '#f9a8d4', '#fbcfe8', '#f472b6'];
const HEART_PATH =
  'M12 21C5.5 16 2 12.4 2 8.2 2 5.2 4.3 3 7.1 3 9 3 10.9 4 12 5.8 13.1 4 15 3 16.9 3 19.7 3 22 5.2 22 8.2 22 12.4 18.5 16 12 21Z';

/** One ornament where two loops of the string meet: a bulb, a heart or a flower. */
function Ornament({ kind, index, twinkle }: { kind: SeasonId; index: number; twinkle: boolean }) {
  // Out-of-step delays so neighbours never blink together.
  const timing = {
    animationDelay: `${(index * 0.73) % 3}s`,
    animationDuration: `${2.4 + (index % 3) * 0.6}s`,
  };
  if (kind === 'holidays') {
    const color = BULB_COLORS[index % BULB_COLORS.length];
    return (
      <span
        className={twinkle ? 'holiday-bulb holiday-bulb-twinkle' : 'holiday-bulb'}
        style={{
          left: index * BULB_SPACING - 3,
          backgroundColor: color,
          boxShadow: `0 0 6px 1px ${color}, 0 0 14px 2px ${color}66`,
          ...timing,
        }}
      />
    );
  }
  if (kind === 'valentine') {
    const color = HEART_COLORS[index % HEART_COLORS.length];
    return (
      <svg
        viewBox="0 0 24 24"
        className={cn('season-heart', twinkle && 'holiday-bulb-twinkle')}
        style={{
          left: index * BULB_SPACING - 6,
          filter: `drop-shadow(0 0 4px ${color}99)`,
          ...timing,
        }}
      >
        <path d={HEART_PATH} fill={color} />
      </svg>
    );
  }
  const color = BLOSSOM_COLORS[index % BLOSSOM_COLORS.length];
  // Flowers keep still: a blinking flower reads as a fault.
  return (
    <svg
      viewBox="-12 -12 24 24"
      className="season-flower"
      style={{
        left: index * BULB_SPACING - 8,
        transform: `rotate(${(index * 47) % 72}deg) scale(${index % 3 === 1 ? 0.75 : 1})`,
      }}
    >
      {[0, 72, 144, 216, 288].map((turn) => (
        <path
          key={turn}
          d="M0 0C-5.5 -3 -5 -10 -1.6 -11L0 -9.4 1.6 -11C5 -10 5.5 -3 0 0Z"
          fill={color}
          transform={`rotate(${turn})`}
        />
      ))}
      <circle r="2.2" fill="#e11d74" fillOpacity="0.75" />
    </svg>
  );
}

function Garland({
  kind,
  twinkle,
  className,
}: {
  kind: SeasonId;
  twinkle: boolean;
  className: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The last ornament must end inside the strip: one poking past the edge made
    // the whole page a few pixels wider than the phone, which pushed the fixed
    // bottom bar off screen on Android.
    const sync = () =>
      setCount(
        Math.floor(Math.max(0, el.clientWidth - (kind === 'holidays' ? 4 : 9)) / BULB_SPACING) + 1,
      );
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, [kind]);
  return (
    <div
      ref={ref}
      className={`absolute h-6 ${className}`}
      style={{
        backgroundImage: `url("data:image/svg+xml,${WIRES[kind]}")`,
        backgroundRepeat: 'repeat-x',
        backgroundPosition: `${BULB_SPACING / 2}px 0`,
      }}
    >
      {Array.from({ length: count }, (_, i) => (
        <Ornament key={i} kind={kind} index={i} twinkle={twinkle} />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------- Drift */

interface Piece {
  x: number;
  y: number;
  r: number;
  speed: number;
  drift: number;
  phase: number;
  alpha: number;
  /** Which of the season's colors, kept when dark and light switch. */
  tone: number;
}

/** What drifts behind the page in each season. Sizes in px, speeds in px a second. */
interface DriftStyle {
  /** The most pieces on a big and on a small screen, and the screen area each one gets. */
  most: number;
  mostSmall: number;
  area: number;
  size: [number, number];
  /** Negative rises. */
  speed: [number, number];
  sway: [number, number];
  alpha: [number, number];
  /** As many in light as in dark. */
  light: readonly [string, ...string[]];
  dark: readonly [string, ...string[]];
  /** Drawn in a box from -1 to 1. None: a round flake. */
  shape?: string;
}

const DRIFTS: Record<SeasonId, DriftStyle> = {
  holidays: {
    most: 90,
    mostSmall: 35,
    area: 16000,
    size: [0.8, 3],
    speed: [14, 40],
    sway: [6, 20],
    alpha: [0.35, 0.85],
    light: ['rgb(100,116,139)'],
    dark: ['rgb(255,255,255)'],
  },
  valentine: {
    most: 22,
    mostSmall: 10,
    area: 60000,
    size: [4, 9],
    speed: [-22, -10],
    sway: [6, 16],
    alpha: [0.16, 0.4],
    light: ['#fb7185', '#f472b6'],
    dark: ['#fb7185', '#f9a8d4'],
    shape:
      'M0 .8C-.55 .4-.9 .05-.9-.35-.9-.65-.68-.85-.42-.85-.22-.85-.08-.75 0-.58 .08-.75 .22-.85 .42-.85 .68-.85 .9-.65 .9-.35 .9 .05 .55 .4 0 .8Z',
  },
  blossom: {
    most: 46,
    mostSmall: 18,
    area: 30000,
    size: [3.5, 7],
    speed: [16, 36],
    sway: [18, 46],
    alpha: [0.35, 0.75],
    light: ['#f9a8d4', '#f472b6'],
    dark: ['#fbcfe8', '#f9a8d4'],
    shape: 'M0 1C-.75 .45-.72-.55-.22-.95L0-.72 .22-.95C.72-.55 .75 .45 0 1Z',
  },
};

function isDarkMode(): boolean {
  return document.documentElement.classList.contains('dark');
}

function Drift({ kind }: { kind: SeasonId }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    let width = 0;
    let height = 0;
    let pieces: Piece[] = [];
    let frame = 0;
    let last = 0;
    let resizing: ReturnType<typeof setTimeout> | undefined;
    let pause: ReturnType<typeof setTimeout> | undefined;
    // Flakes fall about a pixel per frame at 30 a second: twice as many frames only warm the
    // phone. The wait is a timer, because asking for a frame costs one even if nothing is drawn.
    const slow = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const style = DRIFTS[kind];
    const shape = style.shape && typeof Path2D !== 'undefined' ? new Path2D(style.shape) : null;
    const within = ([low, high]: [number, number]) => low + Math.random() * (high - low);
    let colors = isDarkMode() ? style.dark : style.light;

    const makePiece = (y: number): Piece => ({
      x: Math.random() * width,
      y,
      r: within(style.size),
      speed: within(style.speed),
      drift: within(style.sway),
      phase: Math.random() * Math.PI * 2,
      alpha: within(style.alpha),
      tone: Math.floor(Math.random() * style.dark.length),
    });

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
      const cap = coarse || width < 768 ? style.mostSmall : style.most;
      const target = Math.min(cap, Math.round((width * height) / style.area));
      pieces = pieces.slice(0, target);
      while (pieces.length < target) pieces.push(makePiece(Math.random() * height));
    };

    const draw = (now: number) => {
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
      last = now;
      ctx.clearRect(0, 0, width, height);
      for (const f of pieces) {
        f.y += f.speed * dt;
        f.phase += dt * 0.8;
        if (f.speed > 0 && f.y - f.r > height) Object.assign(f, makePiece(-f.r));
        else if (f.speed < 0 && f.y + f.r < 0) Object.assign(f, makePiece(height + style.size[1]));
        const x = f.x + Math.sin(f.phase) * f.drift;
        ctx.globalAlpha = f.alpha;
        ctx.fillStyle = colors[f.tone] ?? colors[0];
        if (shape) {
          ctx.save();
          ctx.translate(x, f.y);
          // A petal tumbles; a heart only leans from side to side.
          ctx.rotate(kind === 'blossom' ? f.phase : Math.sin(f.phase) * 0.25);
          if (kind === 'blossom') ctx.scale(f.r * (0.35 + 0.65 * Math.abs(Math.cos(f.phase))), f.r);
          else ctx.scale(f.r, f.r);
          ctx.fill(shape);
          ctx.restore();
        } else {
          ctx.beginPath();
          ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (slow) pause = setTimeout(() => (frame = window.requestAnimationFrame(draw)), 20);
      else frame = window.requestAnimationFrame(draw);
    };

    const start = () => {
      if (frame) return;
      last = 0;
      frame = window.requestAnimationFrame(draw);
    };
    const stop = () => {
      clearTimeout(pause);
      window.cancelAnimationFrame(frame);
      frame = 0;
    };
    // A phone's address bar resizes the window many times while it slides away.
    const onResize = () => {
      clearTimeout(resizing);
      resizing = setTimeout(resize, 200);
    };
    const onVisibility = () => (document.hidden ? stop() : start());

    // Follow dark/light switches without remounting.
    const themeObserver = new MutationObserver(() => {
      colors = isDarkMode() ? style.dark : style.light;
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    resize();
    start();
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      themeObserver.disconnect();
      clearTimeout(resizing);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [kind]);
  return <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />;
}

/* ---------------------------------------------------------------- Snowbank */

// Kept low and see-through: it is fixed to the window, so while the page scrolls it sits over
// whatever line passes the bottom edge, and a tall opaque bank hid that line.
function Snowbank({ className }: { className: string }) {
  return (
    <div className={`absolute bottom-0 hidden h-6 xl:block ${className}`}>
      <svg
        className="holiday-snowbank h-full w-full"
        viewBox="0 0 1200 40"
        preserveAspectRatio="none"
      >
        <path
          className="holiday-snowbank-back"
          d="M0 22 C90 10 170 14 260 20 S430 8 540 16 S730 24 820 14 S1010 6 1100 16 S1180 18 1200 14 V40 H0 Z"
        />
        <path
          className="holiday-snowbank-front"
          d="M0 28 C120 20 210 30 330 24 S520 16 640 26 S860 32 960 22 S1130 20 1200 26 V40 H0 Z"
        />
      </svg>
    </div>
  );
}
