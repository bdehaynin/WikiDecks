'use client';

/**
 * components/pack-open-button.tsx
 * ---------------------------------------------------------------------------
 * The one "Open" action under the selected booster on the pack stage. Every
 * pack (standard, themed, monthly, PRO) uses the same frameless text button,
 * so the stage stays the booster covers plus one word: the cover already
 * shows the pack's name and card count, its caption the price, and paid
 * packs confirm the price in a dialog before anything is charged. Tapping
 * the centered cover opens it too.
 */

import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

import { cn } from '@/lib/cn';

/** Shared look, also used by links that stand in for the button (e.g. Get PRO). */
export const PACK_OPEN_ACTION_CLASS =
  'inline-flex min-h-[2.5rem] items-center justify-center gap-2 text-lg font-bold text-emerald-600 transition-colors hover:text-emerald-500 disabled:cursor-not-allowed disabled:opacity-40 dark:text-emerald-400 dark:hover:text-emerald-300';

export function PackOpenButton({
  busy = false,
  busyLabel = 'Opening…',
  children = 'Open',
  className,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  busy?: boolean;
  busyLabel?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <button type="button" {...props} className={cn(PACK_OPEN_ACTION_CLASS, className)}>
      {busy ? (
        <span className="inline-flex items-center gap-2" role="status">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
          {busyLabel}
        </span>
      ) : (
        children
      )}
    </button>
  );
}
