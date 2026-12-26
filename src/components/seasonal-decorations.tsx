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
 *
 * Kept light on purpose:
 * - every layer is `pointer-events: none` and `aria-hidden`, so it never
 *   blocks a click or reaches a screen reader;
 * - the snow is one 2D canvas at a capped pixel ratio, with fewer flakes on
 *   small or touch screens, and it stops drawing while the tab is hidden;
 * - the lights twinkle with an opacity animation only (compositor work);
 * - `prefers-reduced-motion` drops the snow and the twinkle and keeps the
 *   static lights and snowbank;
 * - it sits under the sidebar, top bars and modals (z-30), so nothing in
 *   the chrome is covered.
 *
 * The season is worked out after mount, from the device's local date, so
 * server and client markup match.
 */

import { useEffect, useRef, useState } from 'react';

import { activeSeason, type Season } from '@/lib/seasons';
import { useSeasonalThemeEnabled } from '@/lib/settings';

/** The season running on this device today, or null. Null until mounted. */
export function useActiveSeason(): Season | null {
  const [season, setSeason] = useState<Season | null>(null);
  useEffect(() => {
    // An installed app can stay open for days: look again each time it is brought back.
    const look = () => setSeason(activeSeason(new Date()));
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

  if (season?.id !== 'holidays') return null;
  const shell = layout === 'shell';
  return (
    <>
      {/* Behind the page: flakes crossing the text read as dust on the screen. */}
      {twinkle ? (
        <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
          <Snowfall />
        </div>
      ) : null}
      <div
        aria-hidden
        data-testid="holiday-decorations"
        className="pointer-events-none fixed inset-0 z-30 overflow-hidden"
      >
        <HolidayLights
          twinkle={twinkle}
          className={
            shell
              ? 'right-0 top-0 hidden xl:left-[16.5rem] xl:block'
              : 'inset-x-0 top-[env(safe-area-inset-top,0px)]'
          }
        />
        <Snowbank className={shell ? 'right-0 xl:left-[16.5rem]' : 'inset-x-0'} />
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
  if (season?.id !== 'holidays') return null;
  return (
    <div aria-hidden className="pointer-events-none">
      <HolidayLights twinkle={twinkle} className={className} />
    </div>
  );
}

/* ------------------------------------------------------------------ Lights */

/** WikiDecks accents: emerald, sky, amber, rose, violet. */
const BULB_COLORS = ['#34d399', '#38bdf8', '#fbbf24', '#fb7185', '#a78bfa'];
const BULB_SPACING = 56;
/** Wire sag, drawn as one repeating SVG tile so the wire costs one paint. */
const WIRE_TILE = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${BULB_SPACING}" height="20" viewBox="0 0 ${BULB_SPACING} 20"><path d="M0 2 Q${BULB_SPACING / 2} 18 ${BULB_SPACING} 2" fill="none" stroke="#64748b" stroke-opacity="0.55" stroke-width="1.5"/></svg>`,
);

function HolidayLights({ twinkle, className }: { twinkle: boolean; className: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The last 7px bulb must end inside the strip: one poking past the edge made
    // the whole page a few pixels wider than the phone, which pushed the fixed
    // bottom bar off screen on Android.
    const sync = () => setCount(Math.floor(Math.max(0, el.clientWidth - 4) / BULB_SPACING) + 1);
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className={`absolute h-6 ${className}`}
      style={{
        backgroundImage: `url("data:image/svg+xml,${WIRE_TILE}")`,
        backgroundRepeat: 'repeat-x',
        backgroundPosition: `${BULB_SPACING / 2}px 0`,
      }}
    >
      {Array.from({ length: count }, (_, i) => {
        const color = BULB_COLORS[i % BULB_COLORS.length];
        return (
          <span
            key={i}
            className={twinkle ? 'holiday-bulb holiday-bulb-twinkle' : 'holiday-bulb'}
            style={{
              left: i * BULB_SPACING - 3,
              backgroundColor: color,
              boxShadow: `0 0 6px 1px ${color}, 0 0 14px 2px ${color}66`,
              // Out-of-step delays so neighbours never blink together.
              animationDelay: `${(i * 0.73) % 3}s`,
              animationDuration: `${2.4 + (i % 3) * 0.6}s`,
            }}
          />
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------- Snow */

interface Flake {
  x: number;
  y: number;
  r: number;
  speed: number;
  drift: number;
  phase: number;
  alpha: number;
}

function isDarkMode(): boolean {
  return document.documentElement.classList.contains('dark');
}

function Snowfall() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    let width = 0;
    let height = 0;
    let flakes: Flake[] = [];
    let frame = 0;
    let last = 0;
    let resizing: ReturnType<typeof setTimeout> | undefined;
    let pause: ReturnType<typeof setTimeout> | undefined;
    // Flakes fall about a pixel per frame at 30 a second: twice as many frames only warm the
    // phone. The wait is a timer, because asking for a frame costs one even if nothing is drawn.
    const slow = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    let color = isDarkMode() ? '255,255,255' : '100,116,139';

    const makeFlake = (y: number): Flake => ({
      x: Math.random() * width,
      y,
      r: 0.8 + Math.random() * 2.2,
      speed: 14 + Math.random() * 26,
      drift: 6 + Math.random() * 14,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.35 + Math.random() * 0.5,
    });

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
      const cap = coarse || width < 768 ? 35 : 90;
      const target = Math.min(cap, Math.round((width * height) / 16000));
      flakes = flakes.slice(0, target);
      while (flakes.length < target) flakes.push(makeFlake(Math.random() * height));
    };

    const draw = (now: number) => {
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
      last = now;
      ctx.clearRect(0, 0, width, height);
      for (const f of flakes) {
        f.y += f.speed * dt;
        f.phase += dt * 0.8;
        if (f.y - f.r > height) Object.assign(f, makeFlake(-f.r));
        const x = f.x + Math.sin(f.phase) * f.drift;
        ctx.globalAlpha = f.alpha;
        ctx.fillStyle = `rgb(${color})`;
        ctx.beginPath();
        ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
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
      color = isDarkMode() ? '255,255,255' : '100,116,139';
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
  }, []);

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
