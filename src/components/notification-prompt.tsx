'use client';

/**
 * components/notification-prompt.tsx
 * ---------------------------------------------------------------------------
 * Post-install notifications sheet: once WikiDecks runs from the home screen
 * (standalone display) on a phone, a signed-in player who has not decided
 * about notifications yet gets one bottom sheet offering to enable them.
 *
 * It is the follow-up to `MobileInstallBanner` (which only shows in the
 * browser), so the two never appear together. iOS only allows web push for
 * installed apps, which is why the prompt waits for the install. The
 * permission request runs directly inside the button tap (browsers require a
 * gesture). "No thanks" (or the close button) is remembered for good, so a
 * player who does not want notifications is never asked again (Settings
 * still has the switch); a granted or blocked permission, an
 * unsupported browser or an unconfigured deployment never shows the sheet.
 */

import { useCallback, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Bell, X } from 'lucide-react';

import { declineNotifyPrompt, hasDeclinedNotifyPrompt, isStandaloneDisplay } from '@/lib/pwa';
import { getMobileOs, isCapacitorNative } from '@/lib/platform';
import { enableWebPush, getWebPushState, supportsWebPush } from '@/lib/web-push';

export function NotificationPrompt() {
  const { status } = useSession();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (status !== 'authenticated') return;
    if (isCapacitorNative() || !isStandaloneDisplay()) return;
    if (getMobileOs(window.navigator.userAgent, window.navigator.maxTouchPoints ?? 0) === null) {
      return;
    }
    if (!supportsWebPush() || Notification.permission !== 'default') return;
    if (hasDeclinedNotifyPrompt()) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void getWebPushState()
        .then((state) => {
          if (!cancelled && state === 'disabled') setVisible(true);
        })
        .catch(() => {});
    }, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [status]);

  const dismiss = useCallback(() => {
    declineNotifyPrompt();
    setVisible(false);
  }, []);

  async function enable() {
    setBusy(true);
    setError(null);
    try {
      await enableWebPush();
      setVisible(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not enable notifications.');
    } finally {
      setBusy(false);
    }
  }

  if (!visible) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/60 backdrop-blur-sm lg:hidden"
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Turn on notifications"
        className="w-full rounded-t-2xl bg-zinc-950 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] ring-1 ring-white/10"
      >
        <div className="flex items-start gap-3">
          <span
            aria-hidden
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 ring-1 ring-inset ring-emerald-400/40"
          >
            <Bell className="h-5 w-5 text-emerald-400" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              Notifications
            </span>
            <span className="block text-lg font-bold text-white">Never miss a thing</span>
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
        <p className="mt-3 text-sm leading-relaxed text-slate-400">
          Get notified when someone offers you a trade, outbids you on an auction, or a friend
          challenges you.
        </p>
        {error ? (
          <p role="alert" className="mt-2 text-sm text-rose-400">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          onClick={() => void enable()}
          disabled={busy}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-400 px-4 py-3 text-sm font-bold text-emerald-950 transition-transform hover:scale-[1.01] disabled:opacity-60"
        >
          <Bell className="h-4 w-4" aria-hidden />
          Turn on notifications
        </button>
        <button
          type="button"
          onClick={dismiss}
          className="mt-2 w-full rounded-xl px-4 py-3 text-sm font-semibold text-slate-200 ring-1 ring-inset ring-white/15 transition-colors hover:bg-white/5"
        >
          No thanks
        </button>
      </div>
    </div>
  );
}
