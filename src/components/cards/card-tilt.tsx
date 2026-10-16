'use client';

import { useRef, type ReactNode } from 'react';

/** Detail-preview tilt, centered on the pointer and neutral when it leaves. */
export function CardTilt({ children }: { children: ReactNode }) {
  const face = useRef<HTMLDivElement>(null);
  function reset() {
    if (face.current) face.current.style.transform = 'rotateX(0deg) rotateY(0deg)';
  }

  return (
    <div
      data-testid="card-detail-tilt"
      style={{ perspective: '1000px' }}
      onPointerMove={(event) => {
        if (event.pointerType === 'touch') return;
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (!bounds.width || !bounds.height || !face.current) return;
        const x = Math.max(
          -1,
          Math.min(1, ((event.clientX - bounds.left) / bounds.width - 0.5) * 2),
        );
        const y = Math.max(
          -1,
          Math.min(1, ((event.clientY - bounds.top) / bounds.height - 0.5) * 2),
        );
        face.current.style.transform = `rotateX(${-y * 7}deg) rotateY(${x * 7}deg)`;
      }}
      onPointerLeave={reset}
      onPointerCancel={reset}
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
