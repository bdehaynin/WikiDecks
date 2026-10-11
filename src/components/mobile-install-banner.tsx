'use client';

/**
 * components/mobile-install-banner.tsx
 * ---------------------------------------------------------------------------
 * Post-login install flow: a mobile-only bottom sheet plus the OS-aware
 * install modal it shares with the landing page.
 *
 * - The banner shows for signed-in players on mobile viewports (CSS
 *   `lg:hidden` enforces the viewport rule), unless dismissed (sticky
 *   `localStorage`) or already installed (standalone display).
 * - `Installer` uses the captured native `beforeinstallprompt` event on
 *   Android/Chrome; everywhere else (iOS, or no captured event) it opens
 *   the guide modal with per-OS steps.
 * - `useInstallPrompt` is shared with the landing CTA so guests get the
 *   same flow without duplicating the event wiring.
 */

import { useCallback, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Download, Share, X } from 'lucide-react';

import {
  dismissInstallBanner,
  isInstallDismissed,
  isIosDevice,
  isStandaloneDisplay,
  shouldShowInstallBanner,
} from '@/lib/pwa';
import { cn } from '@/lib/cn';

/** Minimal shape of the one-shot install event. */
export interface DeferredInstallPrompt {
  prompt: () => void;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Capture the native install event once and report the platform.
 * `deferred` is set only when the browser offers a real prompt; iOS
 * never does, so the guide modal covers it.
 */
export function useInstallPrompt(): {
  deferred: DeferredInstallPrompt | null;
  isIos: boolean;
} {
  const [deferred, setDeferred] = useState<DeferredInstallPrompt | null>(null);
  const [isIos, setIsIos] = useState(false);

  useEffect(() => {
    setIsIos(isIosDevice(window.navigator.userAgent));
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferred(event as unknown as DeferredInstallPrompt);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  return { deferred, isIos };
}

/**
 * OS-aware install instructions. Android-with-prompt never lands here
 * (the native prompt runs instead); Android-without-prompt gets the
 * browser-menu steps, iOS the share-menu steps.
 */
export function InstallGuideModal({ isIos, onClose }: { isIos: boolean; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Install WikiDecks"
        className="w-full max-w-md space-y-4 rounded-t-2xl bg-zinc-950 p-5 ring-1 ring-white/10 sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-white">Install WikiDecks</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        {isIos ? (
          <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-300">
            <li>
              Tap the share icon <Share className="inline h-4 w-4" aria-hidden /> at the bottom of
              Safari.
            </li>
            <li>
              Scroll down and choose <strong>&ldquo;Add to Home Screen&rdquo;</strong>.
            </li>
            <li>Confirm with &ldquo;Add&rdquo; at the top right.</li>
          </ol>
        ) : (
          <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-300">
            <li>Open the browser menu (⋮ at the top right).</li>
            <li>
              Choose <strong>&ldquo;Add to Home screen&rdquo;</strong> or &ldquo;Install app&rdquo;.
            </li>
            <li>Confirm to pin WikiDecks to your home screen.</li>
          </ol>
        )}
        <button type="button" onClick={onClose} className="btn-ghost w-full">
          Got it
        </button>
      </div>
    </div>
  );
}

/** Post-login mobile bottom sheet (English copy per the install spec). */
export function MobileInstallBanner() {
  const { status } = useSession();
  const { deferred, isIos } = useInstallPrompt();
  const [visible, setVisible] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    setVisible(
      shouldShowInstallBanner({
        status,
        dismissed: isInstallDismissed(),
        standalone: isStandaloneDisplay(),
      }),
    );
  }, [status]);

  const dismiss = useCallback(() => {
    dismissInstallBanner();
    setVisible(false);
  }, []);

  async function install() {
    if (deferred) {
      deferred.prompt();
      try {
        const choice = await deferred.userChoice;
        if (choice.outcome === 'accepted') {
          dismiss();
          return;
        }
      } catch {
        // A rejected choice is a "later": fall through to the guide.
      }
      setGuideOpen(true);
      return;
    }
    setGuideOpen(true);
  }

  if (!visible) return null;

  return (
    <>
      <div
        className="fixed inset-x-0 bottom-0 z-50 p-4 lg:hidden"
        role="dialog"
        aria-label="Install WikiDecks"
      >
        <div className="rounded-2xl bg-zinc-950 p-4 shadow-card ring-1 ring-white/10">
          <div className="flex items-start gap-3">
            <span
              aria-hidden
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 ring-1 ring-inset ring-emerald-400/40"
            >
              <Download className="h-5 w-5 text-emerald-400" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                App
              </span>
              <span className="block text-base font-bold text-white">Install WikiDecks</span>
            </span>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Close"
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            Add WikiDecks to your home screen: full-screen play and notifications for your trades,
            auctions and battles.
          </p>
          <button
            type="button"
            onClick={() => void install()}
            className={cn(
              'mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-400 px-4 py-2.5',
              'text-sm font-bold text-emerald-950 transition-transform hover:scale-[1.01]',
            )}
          >
            <Download className="h-4 w-4" aria-hidden />
            Install
          </button>
          <button
            type="button"
            onClick={dismiss}
            className="mt-2 w-full rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-200 ring-1 ring-inset ring-white/15 transition-colors hover:bg-white/5"
          >
            Later
          </button>
        </div>
      </div>
      {guideOpen ? <InstallGuideModal isIos={isIos} onClose={() => setGuideOpen(false)} /> : null}
    </>
  );
}

/**
 * Landing-page install CTA: opens the same OS-aware flow for visitors
 * (native prompt when captured, guide modal otherwise).
 */
export function LandingInstallCta() {
  const { deferred, isIos } = useInstallPrompt();
  const [guideOpen, setGuideOpen] = useState(false);

  async function install() {
    if (deferred) {
      deferred.prompt();
      try {
        await deferred.userChoice;
      } catch {
        setGuideOpen(true);
      }
      return;
    }
    setGuideOpen(true);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void install()}
        className="btn-ghost"
        title="Add WikiDecks to your home screen"
      >
        <Download className="h-4 w-4" aria-hidden />
        Install app
      </button>
      {guideOpen ? <InstallGuideModal isIos={isIos} onClose={() => setGuideOpen(false)} /> : null}
    </>
  );
}
