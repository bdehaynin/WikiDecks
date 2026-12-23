'use client';

/**
 * components/pack-opener-3d.tsx
 * ---------------------------------------------------------------------------
 * Interactive 3D foil booster pack: drag to rotate, swipe along the top edge
 * to tear it open (or, with `gesture="tap"`, a single click/tap plays the
 * full tear). Built around `PackEngine` (see lib/packs3d/engine.ts) —
 * a procedurally-shaped mesh with a hand-rolled holographic-foil shader, not
 * an imported 3D model, so re-skinning it is just swapping `frontSrc` /
 * `backSrc` for your own card-back art.
 *
 * This component only renders the sealed-pack scene and reports gestures; it
 * has no opinion about what happens after the tear completes (coins, what
 * cards came out, navigation...) — that stays with the caller, same as
 * `PackOpeningExperience` keeps `BoosterReveal` presentational.
 */

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

import type { PackEngine } from '@/lib/packs3d/engine';
import { packCanvasStyle } from '@/lib/packs3d/canvas-style';
import { cn } from '@/lib/cn';

/**
 * three.js is a third of the page's code, and pages such as Settings only need
 * it once a pack is on screen, so the engine loads on its own. The packs page
 * calls this early because it always shows packs.
 */
export function loadPackEngine() {
  return import('@/lib/packs3d/engine');
}

/** Imperative controls, for a "skip the gesture" button or keyboard/test access. */
export interface PackOpener3DHandle {
  /** Plays the tear-and-fling animation programmatically, as if fully swiped. */
  tearOpen: (dir?: 1 | -1) => void;
  /** Snaps the pack back to face the viewer. */
  faceFront: () => void;
}

export interface PackOpener3DProps {
  /** Front-face artwork (foil pack illustration). Any image URL. */
  frontSrc: string;
  /** Back-face artwork. */
  backSrc: string;
  /** Optional greyscale wrinkle heightmap; a procedural default is used if omitted. */
  crinkleSrc?: string;
  /** Width-to-height ratio of the flattened pack. Defaults to a standard card ratio. */
  aspect?: number;
  /** How many cards are sealed inside — only affects how puffy the pack looks. */
  cardCount?: number;
  /**
   * Holographic shimmer intensity: `false` disables it, `true` (or omitted)
   * is full strength, a number 0..1 tunes it in between. Lower it for art
   * whose background reads bright overall - the shader's "bright pixel"
   * foil bonus otherwise washes out across the whole face instead of just
   * picking out highlights.
   */
  holo?: boolean | number;
  /**
   * `'drag'` (default): drag anywhere to rotate, swipe the top edge to tear.
   * `'tap'`: no rotation — a single click/tap anywhere plays the full tear
   * instantly, for a simpler "tap to open" flow (e.g. on a fixed pack art
   * that doesn't need to be inspected from other angles).
   */
  gesture?: 'drag' | 'tap';
  /**
   * Set `false` for a purely decorative render — e.g. a selection-screen
   * thumbnail — with no pointer handling at all (not even `gesture="tap"`'s
   * click-to-open) and no button semantics. Defaults to `true`.
   */
  interactive?: boolean;
  /** Fired once per completed tear, after the strip has flung away. */
  onOpened?: () => void;
  /** Fired the first time the player starts dragging the tear gesture. */
  onTearStart?: () => void;
  /** Fired once the engine has finished loading textures and can render/tear. */
  onReady?: () => void;
  /** Fired if WebGL isn't available or the context is lost — fall back to a flat image/CSS pack. */
  onFail?: (error: unknown) => void;
  className?: string;
}

const TEAR_BAND = 0.3; // top fraction of the element height that starts a tear gesture
const TEAR_DISTANCE = 0.85; // fraction of element width for a full tear swipe

// Programmatic tear (tap-to-open, or the imperative `tearOpen()` handle):
// animated rather than snapped straight to `cut = 1`, so it reads as a tear
// instead of a jump-cut. Eased in - slow at first as the foil resists, then
// ripping through quickly - mirroring the drag gesture's own progression
// from a real pointer, which this otherwise skips entirely.
const TAP_TEAR_DURATION_MS = 380;

function easeInCubic(t: number): number {
  return t * t * t;
}

export const PackOpener3D = forwardRef<PackOpener3DHandle, PackOpener3DProps>(function PackOpener3D(
  {
    frontSrc,
    backSrc,
    crinkleSrc,
    aspect,
    cardCount,
    holo,
    gesture: gestureMode = 'drag',
    interactive = true,
    onOpened,
    onTearStart,
    onReady,
    onFail,
    className,
  }: PackOpener3DProps,
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<PackEngine | null>(null);
  const tearAnimationFrame = useRef(0);
  /** A tear asked for before the pack was drawn: it waits, or it would play unseen. */
  const tearWhenLoaded = useRef<1 | -1 | null>(null);
  const drawn = useRef(false);
  const gesture = useRef<{
    mode: 'rotate' | 'tear' | null;
    startX: number;
    startY: number;
    dir: 1 | -1 | null;
    cut: number;
    torn: boolean;
  }>({ mode: null, startX: 0, startY: 0, dir: null, cut: 0, torn: false });
  const callbacks = useRef({ onOpened, onTearStart, onReady, onFail });
  callbacks.current = { onOpened, onTearStart, onReady, onFail };

  // A pack that can never be dragged to rotate (no pointer handling at all,
  // or the single-tap gesture) will also never show its back face, so the
  // engine can skip loading a separate back texture and build half the mesh.
  const frontOnly = !interactive || gestureMode === 'tap';

  // New art rebuilds the engine rather than trying to hot-swap textures.
  const skinKey = `${frontSrc}|${backSrc}|${crinkleSrc ?? ''}|${aspect}|${cardCount}|${holo}|${frontOnly}`;
  // three.js takes seconds on a slow phone: the same art stands in, flat, until the pack is drawn.
  const [drawnKey, setDrawnKey] = useState<string | null>(null);
  const standIn =
    drawnKey === skinKey ? null : (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={frontSrc}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 h-full w-full object-contain"
      />
    );
  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;

    let disposed = false;
    let observer: ResizeObserver | null = null;
    loadPackEngine()
      .then(({ PackEngine: Engine }) => {
        if (disposed) return;
        const engine = new Engine(canvas, {
          frontSrc,
          backSrc,
          crinkleSrc,
          aspect,
          cardCount,
          holo,
          frontOnly,
          onReady: () => {
            drawn.current = true;
            setDrawnKey(skinKey);
            callbacks.current.onReady?.();
            const early = tearWhenLoaded.current;
            tearWhenLoaded.current = null;
            if (early) playTearOpen(early);
          },
          onFail: (error) => callbacks.current.onFail?.(error),
          onTornComplete: () => callbacks.current.onOpened?.(),
        });
        engineRef.current = engine;
        const rect = host.getBoundingClientRect();
        engine.resize(rect.width, rect.height);
        observer = new ResizeObserver(([entry]) => {
          if (entry) engine.resize(entry.contentRect.width, entry.contentRect.height);
        });
        observer.observe(host);
        engine.start();
      })
      .catch((error: unknown) => {
        // No WebGL, or the engine's code did not load: the caller shows a flat pack.
        if (!disposed) callbacks.current.onFail?.(error);
      });

    return () => {
      disposed = true;
      observer?.disconnect();
      cancelAnimationFrame(tearAnimationFrame.current);
      engineRef.current?.dispose();
      engineRef.current = null;
      drawn.current = false;
    };
    // `skinKey` stands for every input the engine is built from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skinKey]);

  function playTearOpen(dir: 1 | -1 = 1) {
    if (!engineRef.current || !drawn.current) {
      tearWhenLoaded.current = dir;
      return;
    }
    callbacks.current.onTearStart?.();
    const start = performance.now();
    const step = (now: number) => {
      const engine = engineRef.current;
      if (!engine) return; // disposed mid-animation - nothing left to drive
      const linear = Math.min(1, (now - start) / TAP_TEAR_DURATION_MS);
      const progress = easeInCubic(linear);
      const torn = linear >= 1;
      engine.setTear(progress, dir, progress, torn);
      if (!torn) tearAnimationFrame.current = requestAnimationFrame(step);
    };
    tearAnimationFrame.current = requestAnimationFrame(step);
  }

  function pointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (gestureMode === 'tap') return;
    const host = hostRef.current;
    const engine = engineRef.current;
    if (!host || !engine) return;
    (event.target as Element).setPointerCapture(event.pointerId);
    const rect = host.getBoundingClientRect();
    const localY = (event.clientY - rect.top) / rect.height;
    const g = gesture.current;
    if (localY <= TEAR_BAND) {
      g.mode = 'tear';
      g.startX = event.clientX;
      g.startY = event.clientY;
      g.dir = null;
      g.cut = 0;
      g.torn = false;
      callbacks.current.onTearStart?.();
    } else {
      g.mode = 'rotate';
      engine.grab(event.clientX, event.clientY);
    }
  }

  function pointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (gestureMode === 'tap') return;
    const host = hostRef.current;
    const engine = engineRef.current;
    const g = gesture.current;
    if (!host || !engine || !g.mode) return;
    if (g.mode === 'rotate') {
      engine.move(event.clientX, event.clientY);
      return;
    }
    const rect = host.getBoundingClientRect();
    const dx = event.clientX - g.startX;
    if (g.dir === null && Math.abs(dx) > 4) g.dir = dx >= 0 ? 1 : -1;
    const dir = g.dir ?? 1;
    const progress = Math.min(1, Math.abs(dx) / (rect.width * TEAR_DISTANCE));
    g.cut = progress;
    const torn = progress >= 1;
    g.torn = torn;
    engine.setTear(progress, dir, progress, torn);
  }

  function pointerUp() {
    if (gestureMode === 'tap') return;
    const g = gesture.current;
    if (g.mode === 'rotate') {
      engineRef.current?.release();
    } else if (g.mode === 'tear' && !g.torn) {
      // Didn't reach the end of the swipe: let it snap back.
      engineRef.current?.setTear(0, g.dir ?? 1, 0, false);
    }
    g.mode = null;
  }

  const tapped = useRef(false);
  function tapOpen() {
    if (tapped.current) return;
    tapped.current = true;
    playTearOpen();
  }
  function tapKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    tapOpen();
  }

  useImperativeHandle(
    ref,
    () => ({
      tearOpen: (dir = 1) => playTearOpen(dir),
      faceFront: () => engineRef.current?.faceFront(),
    }),
    [],
  );

  if (!interactive) {
    return (
      <div ref={hostRef} aria-hidden className={cn('relative', className)}>
        {standIn}
        <canvas key={skinKey} ref={canvasRef} style={packCanvasStyle as React.CSSProperties} />
      </div>
    );
  }

  return (
    <div
      ref={hostRef}
      role="button"
      tabIndex={0}
      aria-label="Open pack"
      className={cn(
        'relative touch-none select-none',
        gestureMode === 'tap' && 'cursor-pointer',
        className,
      )}
      onPointerDown={gestureMode === 'tap' ? undefined : pointerDown}
      onPointerMove={gestureMode === 'tap' ? undefined : pointerMove}
      onPointerUp={gestureMode === 'tap' ? undefined : pointerUp}
      onPointerCancel={gestureMode === 'tap' ? undefined : pointerUp}
      onClick={gestureMode === 'tap' ? tapOpen : undefined}
      onKeyDown={gestureMode === 'tap' ? tapKeyDown : undefined}
    >
      {standIn}
      <canvas key={skinKey} ref={canvasRef} style={packCanvasStyle as React.CSSProperties} />
    </div>
  );
});
