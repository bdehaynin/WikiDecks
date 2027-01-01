/**
 * components/qr-window.tsx
 * ---------------------------------------------------------------------------
 * An address as a code to scan: for friends in the same room, or the viewers
 * of a stream. Load it lazily, the encoder is only needed once it opens.
 */

'use client';

import { useMemo } from 'react';
import qrcode from 'qrcode-generator';

import { ModalShell } from './modal-shell';

/** The blank edge that the standard asks for, in squares. */
const QUIET = 4;

/** The dark squares of the code as one SVG path, and the width of the whole drawing. */
export function qrPath(text: string): { path: string; size: number } {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const count = code.getModuleCount();
  let path = '';
  for (let y = 0; y < count; y += 1)
    for (let x = 0; x < count; x += 1)
      if (code.isDark(y, x)) path += `M${x + QUIET} ${y + QUIET}h1v1h-1z`;
  return { path, size: count + 2 * QUIET };
}

export function QrWindow({
  title,
  url,
  caption,
  onClose,
}: {
  title: string;
  url: string;
  caption: string;
  onClose: () => void;
}) {
  const { path, size } = useMemo(() => qrPath(url), [url]);
  return (
    <ModalShell title={title} onClose={onClose}>
      {/* Dark on white in both themes: many cameras can't read the opposite. */}
      <svg
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={`QR code for ${url}`}
        shapeRendering="crispEdges"
        className="mx-auto block h-auto max-h-[60dvh] w-full rounded-xl"
      >
        <rect width={size} height={size} fill="#fff" />
        <path d={path} fill="#000" />
      </svg>
      <p className="mt-3 text-center font-mono text-2xl font-bold tracking-[0.2em] text-ink">
        {caption}
      </p>
    </ModalShell>
  );
}
