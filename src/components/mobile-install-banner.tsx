'use client';

/**
 * components/mobile-install-banner.tsx
 * ---------------------------------------------------------------------------
 * Post-login install flow: a mobile-only bottom sheet plus the OS-aware
 * install guide it shares with the landing page.
 *
 * - The sheet shows once per *login* (a `sessionStorage` flag stamped at
 *   sign-in and consumed here), 1.2 s after load; a new account gets it after
 *   a pack instead, once. Never when snoozed (3-day
 *   `localStorage` stamp on either button), already installed (standalone
 *   display or a completed install), on desktop, or inside a native shell.
 * - The guide renders exactly one branch: in-app webviews get a "Copy link"
 *   button (they cannot install at all), Android with a captured native
 *   prompt gets an Install button, modern iOS Safari gets current Apple menu instructions,
 *   older Safari gets the share-sheet guide; other browsers get manual
 *   steps. "Later" (the snooze path) is always present.
 * - `useInstallPrompt` is shared with the landing CTA so guests get the
 *   same flow without duplicating the event wiring.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Check, Copy, Download, Share, X } from 'lucide-react';

import {
  consumeFreshLogin,
  hasAnsweredInstallPrompt,
  hasDeclinedNotifyPrompt,
  isInstallPromptSnoozed,
  isStandaloneDisplay,
  OPEN_INSTALL_PROMPT_EVENT,
  PACK_FINISHED_EVENT,
  snoozeInstallPrompt,
} from '@/lib/pwa';
import {
  getIphoneSafariVersion,
  getMobileOs,
  isCapacitorNative,
  isInAppBrowser,
  type MobileOs,
} from '@/lib/platform';

import { cn } from '@/lib/cn';
import { useDialogControls } from './use-dialog-controls';

/** Minimal shape of the one-shot install event. */
export interface DeferredInstallPrompt {
  prompt: () => void;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Capture the native install event once and report the platform.
 * `preventDefault` suppresses Chrome's own mini-infobar so our sheet owns
 * the moment; `appinstalled` retires the flow wherever it completes.
 */
export function useInstallPrompt(): {
  deferred: DeferredInstallPrompt | null;
  spendDeferred: () => void;
  installed: boolean;
  os: MobileOs | null;
  inApp: boolean;
  safariVersion: number | null;
} {
  const [deferred, setDeferred] = useState<DeferredInstallPrompt | null>(null);
  const [installed, setInstalled] = useState(() => isStandaloneDisplay());
  const [os, setOs] = useState<MobileOs | null>(null);
  const [inApp, setInApp] = useState(false);
  const [safariVersion, setSafariVersion] = useState<number | null>(null);

  useEffect(() => {
    const ua = window.navigator.userAgent;
    setOs(getMobileOs(ua, window.navigator.maxTouchPoints ?? 0));
    setInApp(isInAppBrowser(ua));
    setSafariVersion(getIphoneSafariVersion(ua));
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferred(event as unknown as DeferredInstallPrompt);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  /** The browser accepts one `prompt()` per event; after it, only the manual steps work. */
  const spendDeferred = useCallback(() => setDeferred(null), []);
  return { deferred, spendDeferred, installed, os, inApp, safariVersion };
}

/**
 * OS-aware install instructions: exactly one branch renders. Android with
 * a captured prompt never lands here (the native Install button runs
 * instead); the modal covers in-app dead ends, the iOS five-step and the
 * two-step fallback.
 */
export function InstallGuideModal({
  os,
  inApp,
  safariVersion,
  canPromptNatively,
  onNativeInstall,
  onClose,
}: {
  os: MobileOs | null;
  inApp: boolean;
  safariVersion: number | null;
  canPromptNatively: boolean;
  /** Runs the captured native prompt; null when the browser withheld it. */
  onNativeInstall: (() => void) | null;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useDialogControls(panel, onClose);
  const [copied, setCopied] = useState(false);

  async function copyLink() {
    try {
      await window.navigator.clipboard.writeText(window.location.origin);
      setCopied(true);
    } catch {
      // No clipboard (or denied): the origin stays visible for manual copy.
      setCopied(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Install WikiDecks"
        className="w-full max-w-md space-y-4 rounded-t-2xl bg-[var(--panel-solid)] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] ring-1 ring-[var(--border2)] sm:rounded-2xl sm:pb-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-ink">Install WikiDecks</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-ink-muted transition-colors hover:bg-black/5 hover:text-ink dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        {inApp ? (
          <>
            <ol className="list-decimal space-y-2 pl-5 text-sm text-ink-body">
              <li>
                This page is open inside another app, which does not allow installation. Open its
                menu and tap <strong>&ldquo;Open in browser&rdquo;</strong>, or copy the link into{' '}
                {os === 'ios' ? 'Safari' : 'Chrome'}.
              </li>
              <li className="font-mono text-xs tabular-nums text-ink-muted">
                {typeof window !== 'undefined' ? window.location.origin : ''}
              </li>
            </ol>
            <button
              type="button"
              onClick={() => void copyLink()}
              className="btn-primary inline-flex w-full items-center justify-center gap-2"
            >
              {copied ? (
                <Check className="h-4 w-4" aria-hidden />
              ) : (
                <Copy className="h-4 w-4" aria-hidden />
              )}
              {copied ? 'Link copied' : 'Copy the link'}
            </button>
          </>
        ) : os === 'android' && canPromptNatively && onNativeInstall ? (
          <button
            type="button"
            onClick={onNativeInstall}
            className="btn-primary inline-flex w-full items-center justify-center gap-2"
          >
            <Download className="h-4 w-4" aria-hidden />
            Install
          </button>
        ) : os === 'ios' && (safariVersion ?? 0) >= 26 ? (
          <ol className="list-decimal space-y-2 pl-5 text-sm text-ink-body">
            <li>
              Tap the {safariVersion && safariVersion >= 27 ? 'Page Menu' : 'More'} button, then
              choose <strong>Share</strong>. With a top or bottom toolbar, tap the Share icon{' '}
              <Share className="inline h-4 w-4" aria-hidden /> directly.
            </li>
            <li>
              Scroll down and choose <strong>Add to Home Screen</strong>. If the option is missing,
              tap <strong>Edit Actions</strong> at the bottom of the list to enable it.
            </li>
            <li>
              Turn on <strong>Open as Web App</strong>.
            </li>
            <li>
              Tap <strong>Add</strong>.
            </li>
          </ol>
        ) : (
          <ol
            className={cn(
              'space-y-2 pl-5 text-sm text-ink-body',
              // On a computer these are two ways, not two steps.
              os === null ? 'list-disc' : 'list-decimal',
            )}
          >
            {os === 'ios' ? (
              <>
                <li>
                  Open this page in Safari, then tap the Share icon{' '}
                  <Share className="inline h-4 w-4" aria-hidden />. Depending on your toolbar, you
                  may need to open its menu first.
                </li>
                <li>
                  Scroll down and choose <strong>&ldquo;Add to Home Screen&rdquo;</strong>.
                </li>
                <li>
                  Enable <strong>Open as Web App</strong> if shown, then tap <strong>Add</strong>.
                </li>
              </>
            ) : os === null ? (
              <>
                <li>
                  In Chrome or Edge, click the <strong>install icon</strong> at the right end of the
                  address bar.
                </li>
                <li>
                  In Safari on a Mac, open the <strong>File</strong> menu and choose{' '}
                  <strong>Add to Dock</strong>.
                </li>
              </>
            ) : (
              <>
                <li>Open the browser menu (⋮ at the top right).</li>
                <li>
                  Choose <strong>Install and create shortcut</strong>, then <strong>Install</strong>
                  . Older browser versions may call this <strong>Add to Home screen</strong>.
                </li>
              </>
            )}
          </ol>
        )}
        {os === 'ios' && !inApp ? (
          <p className="mb-5 text-xs text-ink-muted">
            Then open WikiDecks from your home screen and sign in once.
          </p>
        ) : null}
        <button type="button" onClick={onClose} className="btn-ghost w-full">
          Later
        </button>
      </div>
    </div>
  );
}

/** Post-login mobile bottom sheet (English copy). */
/** Same rule as `playerIsBusy` in `notification-prompt.tsx`: change both together. */
function busyAfterPack(): boolean {
  return (
    window.location.pathname !== '/pack' ||
    document.querySelector(
      '[role="dialog"], [data-first-visit-guide], [data-packs-unlocked], [data-pack-reveal]',
    ) !== null
  );
}

export function MobileInstallBanner() {
  const { status } = useSession();
  const { deferred, spendDeferred, installed, os, inApp, safariVersion } = useInstallPrompt();
  const [visible, setVisible] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    if (isCapacitorNative()) return;
    if (status !== 'authenticated') return;
    // Once per login, 1.2 s after load - never per page view.
    const timer = window.setTimeout(() => {
      if (installed || isStandaloneDisplay()) return;
      if (os === null) return;
      if (!consumeFreshLogin()) return;
      if (isInstallPromptSnoozed()) return;
      setVisible(true);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [status, installed, os]);

  // A new account is not asked at its first sight of the game, but once it knows it: after a pack,
  // when the first-visit guide is done and the notifications question, asked first, is answered.
  useEffect(() => {
    if (status !== 'authenticated' || isCapacitorNative()) return;
    let timer: number | undefined;
    const onPackFinished = () => {
      if (!hasDeclinedNotifyPrompt() || hasAnsweredInstallPrompt()) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (installed || isStandaloneDisplay() || os === null || busyAfterPack()) return;
        setVisible(true);
      }, 1200);
    };
    window.addEventListener(PACK_FINISHED_EVENT, onPackFinished);
    return () => {
      window.removeEventListener(PACK_FINISHED_EVENT, onPackFinished);
      window.clearTimeout(timer);
    };
  }, [status, installed, os]);

  const dismiss = useCallback(() => {
    snoozeInstallPrompt();
    setVisible(false);
  }, []);

  const nativeInstall = useCallback(() => {
    if (!deferred) return;
    deferred.prompt();
    spendDeferred();
    void deferred.userChoice
      .then((choice) => {
        if (choice.outcome === 'accepted') dismiss();
        else setGuideOpen(true);
      })
      .catch(() => setGuideOpen(true));
  }, [deferred, spendDeferred, dismiss]);

  const install = useCallback(() => {
    if (deferred) nativeInstall();
    else setGuideOpen(true);
  }, [deferred, nativeInstall]);

  // An Install button elsewhere already is the player's answer: no sheet asking again, and the
  // sheet is hidden on a wide screen, where that button seemed to do nothing.
  useEffect(() => {
    window.addEventListener(OPEN_INSTALL_PROMPT_EVENT, install);
    return () => window.removeEventListener(OPEN_INSTALL_PROMPT_EVENT, install);
  }, [install]);

  return (
    <>
      {visible ? (
        <div
          className="fixed inset-x-0 bottom-0 z-50 p-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] xl:hidden"
          role="dialog"
          aria-label="Install WikiDecks"
        >
          <div className="rounded-2xl bg-[var(--panel-solid)] p-4 shadow-card ring-1 ring-[var(--border2)]">
            <div className="flex items-start gap-3">
              <span
                aria-hidden
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-500/15 ring-1 ring-inset ring-blue-500/40"
              >
                <Download className="h-5 w-5 text-blue-700 dark:text-blue-300" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                  App
                </span>
                <span className="block text-base font-bold text-ink">Install WikiDecks</span>
              </span>
              <button
                type="button"
                onClick={dismiss}
                aria-label="Close"
                className="rounded-lg p-1.5 text-ink-muted transition-colors hover:bg-black/5 hover:text-ink dark:hover:bg-white/10"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <button
              type="button"
              onClick={install}
              className="btn-primary mt-3 flex w-full items-center justify-center gap-2"
            >
              <Download className="h-4 w-4" aria-hidden />
              Install
            </button>
            <button
              type="button"
              onClick={dismiss}
              className="mt-2 w-full rounded-xl px-4 py-2.5 text-sm font-semibold text-ink ring-1 ring-inset ring-[var(--border2)] transition-colors hover:bg-black/5 dark:hover:bg-white/5"
            >
              Later
            </button>
          </div>
        </div>
      ) : null}
      {guideOpen ? (
        <InstallGuideModal
          os={os}
          inApp={inApp}
          safariVersion={safariVersion}
          canPromptNatively={deferred !== null}
          onNativeInstall={deferred ? nativeInstall : null}
          onClose={() => {
            dismiss();
            setGuideOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

/**
 * Landing-page install CTA: opens the same OS-aware flow for visitors
 * (native prompt when captured, guide modal otherwise).
 */
export function LandingInstallCta() {
  const { deferred, os, inApp, safariVersion } = useInstallPrompt();
  const [guideOpen, setGuideOpen] = useState(false);

  function install() {
    if (deferred) {
      deferred.prompt();
      void deferred.userChoice.catch(() => setGuideOpen(true));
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
      {guideOpen ? (
        <InstallGuideModal
          os={os}
          inApp={inApp}
          safariVersion={safariVersion}
          canPromptNatively={deferred !== null}
          onNativeInstall={
            deferred
              ? () => {
                  deferred.prompt();
                  void deferred.userChoice.catch(() => {});
                }
              : null
          }
          onClose={() => setGuideOpen(false)}
        />
      ) : null}
    </>
  );
}
