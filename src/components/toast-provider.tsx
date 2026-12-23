'use client';

/**
 * components/toast-provider.tsx
 * ---------------------------------------------------------------------------
 * Global toast notifications for failed (and notable successful) actions.
 *
 * ## Why a separate channel from inline alerts
 *
 * Inline `role="alert"` banners explain *what* went wrong next to the form;
 * toasts announce *that* something happened when the user's attention is
 * elsewhere - a bid rejected while the modal already closed, a chat message
 * that failed while scrolling, a purchase that failed after navigation.
 * Components keep their inline errors; they *add* a toast so the failure is
 * unmissable.
 *
 * `notify` is a no-op outside the provider (same pattern as `usePlayer`), so
 * isolated component renders never crash.
 */

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

import { cn } from '@/lib/cn';

export type ToastKind = 'error' | 'success' | 'info';

/** An in-app link shown after the message, e.g. "View wishlist". */
export interface ToastLink {
  label: string;
  href: string;
}

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  link?: ToastLink;
}

interface ToastContextValue {
  /** Show a toast. Errors default - call sites pass 'success' explicitly. */
  notify: (message: string, kind?: ToastKind, link?: ToastLink) => void;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

/** Keep the stack readable: oldest toast leaves when a fifth arrives. */
const MAX_TOASTS = 4;

/** Errors linger; confirmations vanish quickly. */
const DISMISS_AFTER_MS: Record<ToastKind, number> = {
  error: 6000,
  success: 3500,
  info: 4000,
};

const LINK_EXTRA_MS = 3000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback(
    (message: string, kind: ToastKind = 'error', link?: ToastLink) => {
      const id = nextId.current++;
      setToasts((current) => [...current.slice(-(MAX_TOASTS - 1)), { id, kind, message, link }]);
      // A toast with a link stays a little longer, so there is time to tap it.
      setTimeout(() => dismiss(id), DISMISS_AFTER_MS[kind] + (link ? LINK_EXTRA_MS : 0));
    },
    [dismiss],
  );

  const value = useMemo(() => ({ notify, dismiss }), [notify, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-1/2 z-[60] flex w-full max-w-sm -translate-x-1/2 flex-col gap-2 px-4 xl:bottom-4"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.kind === 'error' ? 'alert' : 'status'}
            className={cn(
              // Phones show the newest one only: a stack would hide the page.
              'max-sm:[&:not(:last-child)]:hidden',
              'pointer-events-auto flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-sm shadow-card ring-1 ring-inset backdrop-blur-md',
              toast.kind === 'error' && 'bg-red-950/90 text-red-100 ring-red-500/40',
              toast.kind === 'success' && 'bg-emerald-950/90 text-emerald-100 ring-emerald-500/40',
              toast.kind === 'info' && 'bg-surface-raised/95 text-ink-body ring-surface-border',
            )}
          >
            {toast.kind === 'error' ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            ) : toast.kind === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            ) : (
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            )}
            <p className="min-w-0 flex-1 break-words">
              {toast.message}
              {toast.link ? (
                <>
                  {' '}
                  <Link
                    href={toast.link.href}
                    onClick={() => dismiss(toast.id)}
                    className="font-semibold underline underline-offset-2"
                  >
                    {toast.link.label}
                  </Link>
                </>
              ) : null}
            </p>
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              aria-label="Dismiss notification"
              className="shrink-0 rounded p-0.5 opacity-70 transition-opacity hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** One object, so effects that depend on `notify` do not run again each render. */
const NO_TOASTS = { notify: () => undefined, dismiss: () => undefined };

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (context) return context;
  return NO_TOASTS;
}
