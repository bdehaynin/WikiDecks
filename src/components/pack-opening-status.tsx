'use client';

/**
 * components/pack-opening-status.tsx
 * ---------------------------------------------------------------------------
 * The pack stage has no Open button: tapping the centered booster opens it
 * (see `PackCarousel`). Paid packs still confirm their price in a dialog
 * first. While a pack is being opened, this line under the booster says so,
 * because the reveal can take a moment when a card is freshly made from a
 * Wikipedia article.
 */

import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export function PackOpeningStatus({
  busy,
  label = 'Opening…',
}: {
  busy: boolean;
  label?: ReactNode;
}) {
  if (!busy) return null;
  return (
    <p
      role="status"
      className="inline-flex min-h-[2.5rem] items-center justify-center gap-2 text-sm font-semibold text-ink-secondary"
    >
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      {label}
    </p>
  );
}
