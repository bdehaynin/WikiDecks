/**
 * components/modal-shell.tsx
 * ---------------------------------------------------------------------------
 * Shared modal frame: dimmed backdrop, titled panel, close button. Two
 * presentations: the centered panel (auction modals) and the mobile
 * bottom-sheet (profile photo flows).
 */

'use client';

import type { ReactNode } from 'react';
import { X } from 'lucide-react';

import { cn } from '@/lib/cn';

export function ModalShell({
  title,
  onClose,
  children,
  wide = false,
  sheet = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Roomier panel for wide content. */
  wide?: boolean;
  /** Bottom-sheet on mobile instead of a centered panel. */
  sheet?: boolean;
}) {
  return (
    <div
      className={cn(
        'fixed inset-0 z-50 flex bg-black/70',
        sheet
          ? 'items-end justify-center sm:items-center sm:p-4'
          : 'items-center justify-center p-4',
      )}
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
        className={cn(
          'max-h-[90vh] w-full',
          sheet
            ? 'flex flex-col overflow-hidden rounded-t-2xl bg-zinc-950 ring-1 ring-white/10 sm:rounded-2xl'
            : 'panel space-y-4 overflow-y-auto p-5',
          wide ? 'max-w-lg' : 'max-w-md',
        )}
      >
        <div
          className={cn('flex items-center justify-between', sheet ? 'px-4 pb-1 pt-4' : undefined)}
        >
          <h2
            className={cn('text-base text-white', sheet ? 'font-bold' : 'truncate font-semibold')}
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className={cn(
              'rounded-lg p-1.5 text-slate-400 transition-colors hover:text-slate-100',
              sheet ? 'hover:bg-white/10' : 'hover:bg-surface-raised',
            )}
          >
            <X className={sheet ? 'h-5 w-5' : 'h-4 w-4'} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
