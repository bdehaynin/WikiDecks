/**
 * components/modal-shell.tsx
 * ---------------------------------------------------------------------------
 * Shared modal frame: dimmed backdrop, titled panel, close button. Two
 * presentations: the centered panel (auction modals) and the mobile
 * bottom-sheet (profile photo flows).
 *
 * Rendered through a portal to `document.body` rather than in place. A
 * `fixed inset-0` overlay is normally pinned to the viewport, but any
 * ancestor with a `transform`, `filter` or `backdrop-filter` (the `.panel`
 * utility carries `backdrop-blur-sm`) becomes its containing block instead,
 * shrinking the "fullscreen" overlay down to that ancestor's own box and
 * letting unrelated content stack on top of it. Portaling out from under
 * whatever called this sidesteps the ancestor chain entirely.
 */

'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

import { cn } from '@/lib/cn';

export function ModalShell({
  title,
  onClose,
  children,
  wide = false,
  sheet = false,
  inContent = false,
  bare = false,
  className,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Roomier panel for wide content. */
  wide?: boolean;
  /** Bottom-sheet on mobile instead of a centered panel. */
  sheet?: boolean;
  /**
   * Center on the page content column instead of the whole viewport: on
   * wide desktop the app shell reserves a 15rem sidebar (`xl:pl-[16.5rem]`), so the
   * dialog shifts by the same amount and sits over what the player is
   * looking at. The dimmed backdrop still covers the full screen.
   */
  inContent?: boolean;
  /**
   * No title row: the content brings its own heading (promotional art), and
   * the close button floats over the top-right corner. `title` still names
   * the dialog for screen readers.
   */
  bare?: boolean;
  className?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusable = () =>
      Array.from(
        panel.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]',
        ) ?? [],
      );
    (focusable()[0] ?? panel.current)?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        close.current();
      } else if (event.key === 'Tab') {
        const elements = focusable();
        const first = elements[0];
        const last = elements[elements.length - 1];
        if (!first || !last) {
          event.preventDefault();
          panel.current?.focus();
          return;
        }
        if (
          event.shiftKey &&
          (document.activeElement === first || !panel.current?.contains(document.activeElement))
        ) {
          event.preventDefault();
          last.focus();
        } else if (
          !event.shiftKey &&
          (document.activeElement === last || !panel.current?.contains(document.activeElement))
        ) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', keydown, true);
    return () => {
      document.removeEventListener('keydown', keydown, true);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);
  return createPortal(
    <div
      className={cn(
        'fixed inset-0 z-[60] flex bg-black/70',
        sheet
          ? 'items-end justify-center sm:items-center sm:p-4'
          : 'items-center justify-center p-4',
        inContent && 'xl:pl-[calc(15rem+1rem)]',
      )}
      onClick={onClose}
      role="presentation"
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
        className={cn(
          'max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-full overscroll-y-contain [-webkit-overflow-scrolling:touch] [touch-action:pan-y] sm:max-h-[90vh]',
          sheet
            ? 'flex flex-col overflow-hidden rounded-t-2xl bg-zinc-950 ring-1 ring-white/10 sm:rounded-2xl'
            : 'panel space-y-4 overflow-y-auto p-5',
          wide ? 'max-w-lg' : 'max-w-md',
          bare && 'relative',
          className,
        )}
      >
        {bare ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-3 top-3 z-10 rounded-full bg-white/70 p-1.5 text-slate-600 shadow-sm ring-1 ring-black/5 transition-colors hover:bg-white hover:text-slate-900 dark:bg-black/40 dark:text-white/80 dark:ring-white/10 dark:hover:bg-black/60 dark:hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        ) : (
          <div
            className={cn(
              'flex items-center justify-between',
              sheet ? 'px-4 pb-1 pt-4' : undefined,
            )}
          >
            <h2
              className={cn(
                'text-base',
                // The sheet's dark chrome (bg-zinc-950) doesn't follow the site
                // theme, so its title can't use the theme-reactive `text-ink`
                // token either - that flips to near-black in light mode.
                sheet ? 'font-bold text-white' : 'truncate font-semibold text-ink',
              )}
            >
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className={cn(
                'rounded-lg p-1.5 transition-colors',
                sheet
                  ? 'text-slate-400 hover:bg-white/10 hover:text-white'
                  : 'text-ink-muted hover:bg-surface-raised hover:text-ink-body',
              )}
            >
              <X className={sheet ? 'h-5 w-5' : 'h-4 w-4'} aria-hidden />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}
