'use client';

/**
 * components/pack-opener-3d.tsx
 * ---------------------------------------------------------------------------
 * Interactive 3D foil booster pack: drag to rotate, swipe along the top edge
 * to tear it open (or, with `gesture="tap"`, no rotation: swipe the top edge,
 * or click/tap anywhere to play the full tear). Built around `PackEngine` (see lib/packs3d/engine.ts) —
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
import {
  finishesTear,
  swipeDirection,
  swipeProgress,
  TEAR_BAND,
  TEAR_STARTED,
} from '@/lib/packs3d/tear-gesture';
import { cn } from '@/lib/cn';
import { PACK_STILL_SIZES, packStill } from '@/lib/packs/pack-art';
import { whenPageIsIdle } from '@/lib/when-idle';

/**
 * three.js is a third of the page's code and only an opening needs it, so the
 * engine loads on its own. Pages with a pack to open call `preparePackOpening`.
 */
function loadPackEngine() {
  return import('@/lib/packs3d/engine');
}

/**
 * Gets all a 3D opening of this pack needs, so that it starts at the tap. The downloads start
 * right away, for a quick tap; the work that would hold up the page waits until it is idle.
 */
export async function preparePackOpening(frontSrc: string, cardCount: number): Promise<void> {
  new Image().src = frontSrc;
  const { preparePack } = await loadPackEngine();
  await whenPageIsIdle();
  preparePack(cardCount);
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
   * `'tap'`: no rotation — a click/tap anywhere plays the full tear, and
   * swiping the top edge tears it by hand (e.g. on a fixed pack art that
   * doesn't need to be inspected from other angles).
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
  /** Fired when the foil starts to tear; again if a swipe was given up and retried. */
  onTearStart?: () => void;
  /** Fired once the engine has finished loading textures and can render/tear. */
  onReady?: () => void;
  /** Fired if WebGL isn't available or the context is lost — fall back to a flat image/CSS pack. */
  onFail?: (error: unknown) => void;
  className?: string;
}

// Programmatic tear (tap-to-open, or the imperative `tearOpen()` handle):
// animated rather than snapped straight to `cut = 1`, so it reads as a tear
// instead of a jump-cut. Eased in - slow at first as the foil resists, then
// ripping through quickly - mirroring the drag gesture's own progression
// from a real pointer, which this otherwise skips entirely.
const TAP_TEAR_DURATION_MS = 220;
/** How long the foil takes to close again after a swipe that was given up. */
const CLOSE_DURATION_MS = 140;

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
  /** Set once the pack is open (or certain to open): nothing more to tap or swipe. */
  const opening = useRef(false);
  /** The pointer that just went up had swiped or rotated, so its click is not a tap. */
  const moved = useRef(false);
  const gesture = useRef<{
    mode: 'rotate' | 'tear' | null;
    pointerId: number;
    startX: number;
    dir: 1 | -1 | null;
    cut: number;
    /** The rip was reported (`onTearStart`) during this swipe. */
    started: boolean;
    lastX: number;
    lastT: number;
    /** Pack widths per second, toward the tear. */
    speed: number;
  }>({
    mode: null,
    pointerId: -1,
    startX: 0,
    dir: null,
    cut: 0,
    started: false,
    lastX: 0,
    lastT: 0,
    speed: 0,
  });
  const callbacks = useRef({ onOpened, onTearStart, onReady, onFail });
  callbacks.current = { onOpened, onTearStart, onReady, onFail };

  // A pack that can never be dragged to rotate (no pointer handling at all,
  // or the single-tap gesture) will also never show its back face, so the
  // engine can skip loading a separate back texture and build half the mesh.
  const frontOnly = !interactive || gestureMode === 'tap';

  // New art rebuilds the engine rather than trying to hot-swap textures.
  const skinKey = `${frontSrc}|${backSrc}|${crinkleSrc ?? ''}|${aspect}|${cardCount}|${holo}|${frontOnly}`;
  // three.js takes seconds on a slow phone: a picture of the same pack stands in until it is drawn.
  const [drawnKey, setDrawnKey] = useState<string | null>(null);
  const standIn =
    drawnKey === skinKey ? null : (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        {...(packStill(frontSrc) ?? { src: frontSrc })}
        sizes={PACK_STILL_SIZES}
        alt=""
        decoding="sync"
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
    animateCut(0, 1, dir, TAP_TEAR_DURATION_MS, easeInCubic);
  }

  /** Moves the cut on its own, for a tap or for what is left after a swipe. */
  function animateCut(
    from: number,
    to: 0 | 1,
    dir: 1 | -1,
    duration: number,
    ease: (t: number) => number = (t) => t,
  ) {
    cancelAnimationFrame(tearAnimationFrame.current);
    const start = performance.now();
    const step = (now: number) => {
      const engine = engineRef.current;
      if (!engine) return; // disposed mid-animation - nothing left to drive
      const linear = Math.min(1, Math.max(0, (now - start) / duration));
      const cut = from + (to - from) * ease(linear);
      engine.setTear(cut, dir, cut, to === 1 && linear >= 1);
      if (linear < 1) tearAnimationFrame.current = requestAnimationFrame(step);
    };
    tearAnimationFrame.current = requestAnimationFrame(step);
  }

  function pointerDown(event: React.PointerEvent<HTMLDivElement>) {
    const host = hostRef.current;
    const g = gesture.current;
    // One pointer at a time, and only the main mouse button.
    if (!host || g.mode || opening.current || event.button !== 0) return;
    moved.current = false;
    const rect = host.getBoundingClientRect();
    if ((event.clientY - rect.top) / rect.height <= TEAR_BAND) {
      Object.assign(g, {
        mode: 'tear',
        pointerId: event.pointerId,
        startX: event.clientX,
        dir: null,
        cut: 0,
        started: false,
        lastX: event.clientX,
        lastT: event.timeStamp,
        speed: 0,
      });
    } else if (gestureMode === 'drag' && engineRef.current) {
      g.mode = 'rotate';
      g.pointerId = event.pointerId;
      engineRef.current.grab(event.clientX, event.clientY);
    } else return;
    // The swipe goes on when the pointer leaves the pack.
    host.setPointerCapture?.(event.pointerId);
  }

  function pointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const host = hostRef.current;
    const engine = engineRef.current;
    const g = gesture.current;
    if (!host || !g.mode || event.pointerId !== g.pointerId) return;
    if (g.mode === 'rotate') {
      engine?.move(event.clientX, event.clientY);
      return;
    }
    if (g.dir === null) {
      g.dir = swipeDirection(g.startX, event.clientX);
      if (g.dir === null) return;
      moved.current = true;
      // A swipe tried again takes over from the foil still closing.
      cancelAnimationFrame(tearAnimationFrame.current);
    }
    const rect = host.getBoundingClientRect();
    const seconds = (event.timeStamp - g.lastT) / 1000;
    if (seconds > 0) {
      const speed = ((event.clientX - g.lastX) * g.dir) / rect.width / seconds;
      g.speed = 0.6 * speed + 0.4 * g.speed;
      g.lastX = event.clientX;
      g.lastT = event.timeStamp;
    }
    g.cut = swipeProgress(g.startX, event.clientX, g.dir, rect);
    // Not drawn yet: only the end of the swipe counts, and the rip then plays once it is.
    if (!engine || !drawn.current) return;
    if (!g.started && g.cut >= TEAR_STARTED) {
      g.started = true;
      callbacks.current.onTearStart?.();
    }
    const torn = g.cut >= 1;
    engine.setTear(g.cut, g.dir, g.cut, torn);
    if (torn) {
      opening.current = true;
      g.mode = null;
    }
  }

  function pointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g.mode || event.pointerId !== g.pointerId) return;
    const mode = g.mode;
    g.mode = null;
    if (mode === 'rotate') {
      engineRef.current?.release();
      return;
    }
    if (g.dir === null) return; // never moved: a tap, which the click handles
    // A finger that stopped before it was lifted is not a flick.
    const speed = event.timeStamp - g.lastT > 80 ? 0 : g.speed;
    if (event.type !== 'pointercancel' && finishesTear(g.cut, speed)) {
      opening.current = true;
      if (g.started) animateCut(g.cut, 1, g.dir, TAP_TEAR_DURATION_MS * (1 - g.cut));
      else playTearOpen(g.dir);
    } else if (g.cut > 0) {
      animateCut(g.cut, 0, g.dir, CLOSE_DURATION_MS);
    }
  }

  function tapOpen(event?: React.MouseEvent<HTMLDivElement>) {
    if (opening.current) return;
    // `detail` is 0 for a click that no pointer made (a screen reader's).
    if (event && event.detail > 0) {
      if (moved.current) return;
      // The strip beside the pack catches swipes, not taps.
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top) {
        return;
      }
    }
    opening.current = true;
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
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={pointerUp}
      onPointerCancel={pointerUp}
      onClick={gestureMode === 'tap' ? tapOpen : undefined}
      onKeyDown={gestureMode === 'tap' ? tapKeyDown : undefined}
    >
      {standIn}
      {/* A swipe across the top usually starts and ends beside the pack. */}
      <span
        aria-hidden
        className="absolute -inset-x-10 -top-6 cursor-default"
        style={{ height: `calc(${TEAR_BAND * 100}% + 1.5rem)` }}
      />
      <span aria-hidden className="absolute inset-0" />
      <canvas key={skinKey} ref={canvasRef} style={packCanvasStyle as React.CSSProperties} />
    </div>
  );
});
