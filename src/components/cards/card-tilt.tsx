'use client';

import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';

import { touchTiltIntent } from '@/lib/touch-tilt';

/** Tilt (degrees) at the very edge of the card. */
const MAX_TILT = 12;

const NEUTRAL = 'rotateX(0deg) rotateY(0deg)';

/**
 * Detail-preview tilt, centered on the pointer and neutral when it leaves.
 *
 * With a finger the card tilts as soon as it is touched. The card fills much
 * of a phone screen, so a quick vertical swipe still scrolls the page; a
 * sideways drag, or any drag after a short hold, moves the tilt instead
 * (`lib/touch-tilt.ts`).
 */
export function CardTilt({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement>(null);
  const touching = useRef(false);

  function reset() {
    touching.current = false;
    if (face.current) face.current.style.transform = NEUTRAL;
  }

  function tilt(event: PointerEvent<HTMLDivElement>) {
    // A second finger must not fight the first over the tilt.
    if (event.isPrimary === false) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height || !face.current) return;
    const x = Math.max(-1, Math.min(1, ((event.clientX - bounds.left) / bounds.width - 0.5) * 2));
    const y = Math.max(-1, Math.min(1, ((event.clientY - bounds.top) / bounds.height - 0.5) * 2));
    face.current.style.transform = `rotateX(${-y * MAX_TILT}deg) rotateY(${x * MAX_TILT}deg)`;
  }

  // Native listeners: React registers touchmove as passive, and only a
  // non-passive one can keep the page still while the finger tilts the card.
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    let start: { x: number; y: number; at: number } | null = null;
    let tilting = false;

    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      tilting = false;
      start =
        touch && event.touches.length === 1
          ? { x: touch.clientX, y: touch.clientY, at: event.timeStamp }
          : null;
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!start || !touch || event.touches.length !== 1) return;
      if (!tilting) {
        const intent = touchTiltIntent(
          touch.clientX - start.x,
          touch.clientY - start.y,
          event.timeStamp - start.at,
        );
        if (intent === 'undecided') return;
        if (intent === 'scroll') {
          start = null;
          return;
        }
        tilting = true;
      }
      if (event.cancelable) event.preventDefault();
    };

    element.addEventListener('touchstart', onStart, { passive: true });
    element.addEventListener('touchmove', onMove, { passive: false });
    return () => {
      element.removeEventListener('touchstart', onStart);
      element.removeEventListener('touchmove', onMove);
    };
  }, []);

  return (
    <div
      ref={root}
      data-testid="card-detail-tilt"
      style={{ perspective: '1000px' }}
      onPointerDown={(event) => {
        touching.current = event.pointerType === 'touch';
        if (touching.current) tilt(event);
      }}
      onPointerMove={tilt}
      onPointerUp={(event) => {
        if (event.pointerType === 'touch') reset();
      }}
      onPointerLeave={reset}
      onPointerCancel={reset}
      // Holding a finger on the artwork would otherwise pick the picture up
      // and end the tilt.
      onDragStart={(event) => {
        if (touching.current) event.preventDefault();
      }}
    >
      <div
        ref={face}
        className="transition-transform duration-150 ease-out motion-reduce:transform-none"
      >
        {children}
      </div>
    </div>
  );
}
