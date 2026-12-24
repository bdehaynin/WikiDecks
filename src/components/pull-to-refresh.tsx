'use client';

/**
 * components/pull-to-refresh.tsx
 * ---------------------------------------------------------------------------
 * Pull down at the top of a page on a phone and a small WikiDecks card drops
 * out from under the top bar. It turns from its back (the gold "W" card back)
 * to its face (the holo card from our logo) as the pull reaches the point
 * where letting go reloads; then it spins while the page reloads, and on the
 * fresh page it finishes its turn and slips away.
 *
 * Why a full reload: most views load their data in the browser, so a soft
 * router refresh would leave them stale. A reload is what a player expects
 * from pulling down.
 *
 * Why it replaces the browser's own pull: browsers draw their own spinner,
 * which a page cannot restyle. Calling preventDefault on the first downward
 * touchmove at the top of the page stops it in Chrome, Firefox for Android
 * and Safari, and the card takes over. Installed home-screen apps on iPhone
 * have no pull-to-refresh at all, so there the card is the only way.
 *
 * Kept light:
 * - the blocking touchmove listener exists only while the page is scrolled
 *   to the very top, so ordinary scrolling never waits on JavaScript;
 * - during a pull, styles are written straight to the card in an animation
 *   frame, with no React render per move;
 * - it does nothing when a modal is open, inside dialogs, form fields,
 *   inner scroll panels that are scrolled or contain their own overscroll,
 *   and elements that handle their own drags (`touch-action: none`, such as
 *   the booster tear); `data-no-pull-refresh` opts any element out;
 * - the card is inline SVG, so it loads nothing;
 * - `prefers-reduced-motion` keeps the card upright: no turn, no spin.
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react';

import { OFFLINE_ACTION_EVENT } from '@/lib/offline-action';
import {
  LANDING_KEY,
  REST_PULL,
  cardTilt,
  cardTurn,
  isArmed,
  isFreshLanding,
  pullDistance,
} from '@/lib/pull-to-refresh';

type Phase = 'idle' | 'pulling' | 'armed' | 'refreshing' | 'landing';

/** How far above its anchor the card hides at rest (behind the top bar). */
const HIDDEN_OFFSET = 56;
/** Pull (damped px) over which the card fades in. */
const FADE_IN = 28;
/** A short beat so the card is seen locking into place before the reload. */
const RELOAD_DELAY_MS = 120;

const BLOCKING_SELECTOR = [
  'input',
  'textarea',
  'select',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[role="dialog"]',
  '[aria-modal="true"]',
  '[data-no-pull-refresh]',
].join(',');

function pageScrollTop(): number {
  return Math.max(window.scrollY || 0, document.scrollingElement?.scrollTop ?? 0);
}

/**
 * Whether a touch that starts on `target` may become a pull. Checked once per
 * touch, and only at the top of the page.
 */
export function canStartPull(target: EventTarget | null): boolean {
  if (pageScrollTop() > 0) return false;
  // Modals lock the body; a pull there must not reload the page under them.
  if (document.body.style.overflow === 'hidden') return false;
  let el = target instanceof Element ? target : null;
  while (el && el !== document.body && el !== document.documentElement) {
    if (el.matches(BLOCKING_SELECTOR)) return false;
    const style = window.getComputedStyle(el);
    const touchAction = style.touchAction || '';
    if (touchAction === 'none') return false;
    if (touchAction.includes('pan-x') && !touchAction.includes('pan-y')) return false;
    const overflowY = style.overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
      // An inner panel that is scrolled down, or that keeps its own
      // overscroll, owns the downward pull.
      if (el.scrollTop > 0) return false;
      const overscroll = style.overscrollBehaviorY;
      if (overscroll === 'contain' || overscroll === 'none') return false;
    }
    el = el.parentElement;
  }
  return true;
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

function readLandingStamp(): number | null {
  try {
    const raw = window.sessionStorage.getItem(LANDING_KEY);
    if (raw === null) return null;
    window.sessionStorage.removeItem(LANDING_KEY);
    return Number(raw);
  } catch {
    return null;
  }
}

function writeLandingStamp() {
  try {
    window.sessionStorage.setItem(LANDING_KEY, String(Date.now()));
  } catch {
    // Private mode can refuse storage: the reload still happens, unlanded.
  }
}

export function PullToRefresh({
  onRefresh = () => window.location.reload(),
}: {
  /** Called once a pull is let go past the threshold. Defaults to a reload. */
  onRefresh?: () => void;
}) {
  const reducedMotion = usePrefersReducedMotion();
  const [phase, setPhase] = useState<Phase>('idle');
  const phaseRef = useRef<Phase>('idle');
  const slideRef = useRef<HTMLDivElement>(null);
  const turnRef = useRef<HTMLDivElement>(null);
  const reducedRef = useRef(reducedMotion);
  reducedRef.current = reducedMotion;
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  const go = useCallback((next: Phase) => {
    if (phaseRef.current === next) return;
    phaseRef.current = next;
    setPhase(next);
  }, []);

  // Paint the card for a damped pull. `animate` eases into place (let go);
  // without it the card follows the finger exactly.
  const paint = useCallback((distance: number, animate: boolean) => {
    const slide = slideRef.current;
    const turn = turnRef.current;
    if (!slide || !turn) return;
    const easing = 'cubic-bezier(0.2, 0.9, 0.3, 1.15)';
    slide.style.transition = animate ? `transform 280ms ${easing}, opacity 220ms ease-out` : 'none';
    turn.style.transition = animate ? `transform 280ms ${easing}` : 'none';
    slide.style.transform = `translate3d(0, ${distance - HIDDEN_OFFSET}px, 0)`;
    slide.style.opacity = String(Math.min(1, distance / FADE_IN));
    turn.style.transform = reducedRef.current
      ? 'none'
      : `rotateY(${cardTurn(distance)}deg) rotateZ(${cardTilt(distance)}deg)`;
  }, []);

  // A pull reload stamps sessionStorage; the fresh page lands the card.
  useEffect(() => {
    const stamp = readLandingStamp();
    if (stamp === null || !isFreshLanding(stamp, Date.now())) return;
    paint(REST_PULL, false);
    go('landing');
  }, [go, paint]);

  useEffect(() => {
    let track: { x: number; y: number; decided: boolean; distance: number } | null = null;
    let frame = 0;
    let moveAttached = false;

    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!track || event.touches.length !== 1 || !touch) return;
      const dx = touch.clientX - track.x;
      const dy = touch.clientY - track.y;
      if (!track.decided) {
        // The first move decides: downward and mostly vertical is a pull,
        // anything else is left to the page.
        if (dy <= 0 || Math.abs(dx) > dy) {
          track = null;
          return;
        }
        track.decided = true;
      }
      // Stops the browser's own pull and rubber band for this touch only.
      if (event.cancelable) event.preventDefault();
      track.distance = pullDistance(dy);
      const distance = track.distance;
      go(isArmed(distance) ? 'armed' : 'pulling');
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => paint(distance, false));
    };

    // The blocking listener lives only while the page sits at the top, so
    // ordinary scrolling elsewhere never waits on the main thread.
    const syncMoveListener = () => {
      const atTop = pageScrollTop() <= 0;
      if (atTop && !moveAttached) {
        window.addEventListener('touchmove', onMove, { passive: false });
        moveAttached = true;
      } else if (!atTop && moveAttached && !track) {
        window.removeEventListener('touchmove', onMove);
        moveAttached = false;
      }
    };

    const onStart = (event: TouchEvent) => {
      track = null;
      if (event.touches.length !== 1) return;
      if (phaseRef.current === 'refreshing') return;
      if (!canStartPull(event.target)) return;
      const touch = event.touches[0];
      if (!touch) return;
      syncMoveListener();
      track = { x: touch.clientX, y: touch.clientY, decided: false, distance: 0 };
    };

    const finish = (commit: boolean) => {
      const current = track;
      track = null;
      cancelAnimationFrame(frame);
      if (!current?.decided) return;
      // Reloading without a connection swaps the page for the browser's error page.
      const offline = navigator.onLine === false;
      if (commit && isArmed(current.distance) && offline) {
        window.dispatchEvent(new Event(OFFLINE_ACTION_EVENT));
      }
      if (commit && isArmed(current.distance) && !offline) {
        go('refreshing');
        paint(REST_PULL, true);
        writeLandingStamp();
        window.setTimeout(() => onRefreshRef.current(), RELOAD_DELAY_MS);
        return;
      }
      paint(0, true);
      go('idle');
    };

    const onEnd = () => finish(true);
    const onCancel = () => finish(false);

    syncMoveListener();
    window.addEventListener('scroll', syncMoveListener, { passive: true });
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchend', onEnd, { passive: true });
    window.addEventListener('touchcancel', onCancel, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', syncMoveListener);
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onCancel);
      if (moveAttached) window.removeEventListener('touchmove', onMove);
    };
  }, [go, paint]);

  const onLandingEnd = (event: React.AnimationEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || phaseRef.current !== 'landing') return;
    paint(0, false);
    go('idle');
  };

  const spinning = phase === 'refreshing' && !reducedMotion;
  const landing = phase === 'landing';
  const glowing = phase === 'armed' || phase === 'refreshing';

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top,0px)+3.5rem)] z-[35] flex justify-center xl:top-3"
      data-testid="pull-to-refresh"
      data-phase={phase}
    >
      <span className="sr-only" role="status" aria-live="polite">
        {phase === 'refreshing' ? 'Refreshing the page' : ''}
      </span>
      <div
        ref={slideRef}
        aria-hidden
        className={landing ? 'wd-ptr-land' : undefined}
        onAnimationEnd={onLandingEnd}
        style={{ transform: `translate3d(0, ${-HIDDEN_OFFSET}px, 0)`, opacity: 0 }}
      >
        <div
          style={{
            perspective: '360px',
            filter: glowing ? `${SHADOW} drop-shadow(0 0 7px rgba(250, 204, 21, 0.65))` : SHADOW,
            transition: 'filter 200ms ease-out',
          }}
        >
          <div
            ref={turnRef}
            className={
              spinning ? 'wd-ptr-spin' : landing && !reducedMotion ? 'wd-ptr-settle' : undefined
            }
            style={{
              position: 'relative',
              width: 30,
              height: 42,
              transformStyle: 'preserve-3d',
              transform: reducedMotion ? 'none' : 'rotateY(0deg) rotateZ(-14deg)',
            }}
          >
            <MiniCardBack reducedMotion={reducedMotion} />
            <MiniCardFace reducedMotion={reducedMotion} />
          </div>
        </div>
      </div>
    </div>
  );
}

const FACE_STYLE: React.CSSProperties = {
  position: 'absolute',
  inset: 0,
  backfaceVisibility: 'hidden',
  WebkitBackfaceVisibility: 'hidden',
};

const SHADOW = 'drop-shadow(0 4px 6px rgba(15, 23, 42, 0.35))';

/** The card back: deep indigo, a gold ring and the WikiDecks "W". */
function MiniCardBack({ reducedMotion }: { reducedMotion: boolean }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      viewBox="0 0 30 42"
      width={30}
      height={42}
      // With reduced motion the card never turns, so it shows its face.
      style={{ ...FACE_STYLE, display: reducedMotion ? 'none' : undefined }}
    >
      <defs>
        <linearGradient id={`${id}bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#17214f" />
          <stop offset="1" stopColor="#4c1d95" />
        </linearGradient>
        <linearGradient id={`${id}gold`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fcd34d" />
          <stop offset="0.5" stopColor="#facc15" />
          <stop offset="1" stopColor="#f59e0b" />
        </linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="29" height="41" rx="4" fill={`url(#${id}bg)`} />
      <rect
        x="2.5"
        y="2.5"
        width="25"
        height="37"
        rx="2.5"
        fill="none"
        stroke={`url(#${id}gold)`}
        strokeOpacity="0.55"
        strokeWidth="0.8"
      />
      <circle cx="15" cy="21" r="8.2" fill="none" stroke="#fef3c7" strokeOpacity="0.7" />
      <text
        x="15"
        y="25.2"
        textAnchor="middle"
        fontFamily="var(--font-nunito), Nunito, ui-sans-serif, system-ui, sans-serif"
        fontWeight={900}
        fontSize="11.5"
        fill="#fef3c7"
      >
        W
      </text>
      <rect
        x="0.5"
        y="0.5"
        width="29"
        height="41"
        rx="4"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.22"
      />
    </svg>
  );
}

/** The card face: the holo card from the WikiDecks logo mark. */
function MiniCardFace({ reducedMotion }: { reducedMotion: boolean }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      viewBox="0 0 30 42"
      width={30}
      height={42}
      style={{ ...FACE_STYLE, transform: reducedMotion ? 'none' : 'rotateY(180deg)' }}
    >
      <defs>
        <linearGradient
          id={`${id}holo`}
          gradientUnits="userSpaceOnUse"
          x1="3"
          y1="3"
          x2="27"
          y2="31"
        >
          <stop offset="0" stopColor="#34d399" />
          <stop offset="0.2" stopColor="#22d3ee" />
          <stop offset="0.45" stopColor="#6366f1" />
          <stop offset="0.7" stopColor="#a78bfa" />
          <stop offset="0.88" stopColor="#f472b6" />
          <stop offset="1" stopColor="#fbbf24" />
        </linearGradient>
        <radialGradient id={`${id}shine`} gradientUnits="userSpaceOnUse" cx="9" cy="8" r="18">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.45" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}gold`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fcd34d" />
          <stop offset="0.5" stopColor="#facc15" />
          <stop offset="1" stopColor="#f59e0b" />
        </linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="29" height="41" rx="4" fill="#4f46e5" />
      <rect x="3.5" y="3.5" width="23" height="27" rx="2" fill={`url(#${id}holo)`} />
      <rect x="3.5" y="3.5" width="23" height="27" rx="2" fill={`url(#${id}shine)`} />
      <rect
        x="3.5"
        y="3.5"
        width="23"
        height="27"
        rx="2"
        fill="none"
        stroke={`url(#${id}gold)`}
        strokeWidth="1.1"
      />
      <rect x="3.5" y="33.5" width="13" height="2.2" rx="1.1" fill="#a5b4fc" />
      <circle cx="22.5" cy="34.6" r="1.3" fill="#fcd34d" />
      <circle cx="26" cy="34.6" r="1.3" fill="#38bdf8" />
      <rect
        x="0.5"
        y="0.5"
        width="29"
        height="41"
        rx="4"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.25"
      />
    </svg>
  );
}
