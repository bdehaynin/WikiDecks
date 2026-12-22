'use client';

/**
 * components/notification-prompt.tsx
 * ---------------------------------------------------------------------------
 * The one-time "Never miss a thing" sheet. It offers push notifications on
 * this device and, for players who have not turned them on, the streak and
 * free-pack reminder emails.
 *
 * It appears at one of two moments, never on a cold page load:
 * - Right after the player finishes a pack (`PACK_FINISHED_EVENT`), on any
 *   device: for a new player that is their first pack, the moment the game
 *   has just paid off. It shows on the Packs page only.
 * - Once WikiDecks runs from the home screen on a phone (standalone
 *   display). iOS only allows web push for installed apps, so this is the
 *   follow-up to `MobileInstallBanner`.
 *
 * The permission request runs directly inside the button tap (browsers
 * require a gesture). "No thanks", the close button or any answer is
 * remembered for good on this device (Settings keeps every switch). The
 * sheet stays hidden when there is nothing to offer: push already decided,
 * unsupported or unconfigured, and reminder emails already on.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Bell, X } from 'lucide-react';

import { getUserSettings, setUserSettings } from '@/lib/api-client';
import {
  declineNotifyPrompt,
  hasDeclinedNotifyPrompt,
  isStandaloneDisplay,
  PACK_FINISHED_EVENT,
} from '@/lib/pwa';
import { getMobileOs, isCapacitorNative } from '@/lib/platform';
import { enableWebPush, getWebPushState, supportsWebPush } from '@/lib/web-push';

interface Offer {
  push: boolean;
  email: boolean;
}

async function pushOffered(): Promise<boolean> {
  if (!supportsWebPush() || Notification.permission !== 'default') return false;
  try {
    return (await getWebPushState()) === 'disabled';
  } catch {
    return false;
  }
}

async function emailOffered(): Promise<boolean> {
  try {
    const { settings } = await getUserSettings();
    return settings.emailStreak !== true && settings.emailFreePack !== true;
  } catch {
    return false;
  }
}

/**
 * Never over another window, the first-visit guide, a pack being revealed or a
 * battle. The offer that follows a pack waits for the Packs page, so it doesn't
 * land on whatever the player went on to.
 */
function playerIsBusy(afterPack: boolean): boolean {
  const path = window.location.pathname;
  return (
    path.startsWith('/battle/') ||
    (afterPack && path !== '/pack') ||
    document.querySelector('[role="dialog"], [data-first-visit-guide], [data-pack-reveal]') !== null
  );
}

export function NotificationPrompt() {
  const { status } = useSession();
  const [offer, setOffer] = useState<Offer | null>(null);
  const [emailChecked, setEmailChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const checking = useRef(false);

  const check = useCallback(async (afterPack: boolean) => {
    if (checking.current || hasDeclinedNotifyPrompt()) return;
    checking.current = true;
    try {
      const [push, email] = await Promise.all([pushOffered(), emailOffered()]);
      // The installed-app moment is about push; email alone waits for a pack.
      if (!push && !(afterPack && email)) return;
      // One window at a time: wait for the install banner, the guide or a card to close.
      while (playerIsBusy(afterPack)) {
        await new Promise((resolve) => window.setTimeout(resolve, 2000));
      }
      if (!hasDeclinedNotifyPrompt()) setOffer({ push, email });
    } finally {
      checking.current = false;
    }
  }, []);

  // Installed app on a phone: offer once, shortly after it opens.
  useEffect(() => {
    if (status !== 'authenticated') return;
    if (isCapacitorNative() || !isStandaloneDisplay()) return;
    if (getMobileOs(window.navigator.userAgent, window.navigator.maxTouchPoints ?? 0) === null) {
      return;
    }
    if (!supportsWebPush() || Notification.permission !== 'default') return;
    if (hasDeclinedNotifyPrompt()) return;
    const timer = window.setTimeout(() => void check(false), 1500);
    return () => window.clearTimeout(timer);
  }, [status, check]);

  // Any device: offer after the player finishes a pack.
  useEffect(() => {
    if (status !== 'authenticated' || isCapacitorNative()) return;
    let timer: number | undefined;
    const onPackFinished = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void check(true), 1200);
    };
    window.addEventListener(PACK_FINISHED_EVENT, onPackFinished);
    return () => {
      window.removeEventListener(PACK_FINISHED_EVENT, onPackFinished);
      window.clearTimeout(timer);
    };
  }, [status, check]);

  const dismiss = useCallback(() => {
    declineNotifyPrompt();
    setOffer(null);
  }, []);

  async function accept() {
    if (!offer) return;
    setBusy(true);
    setError(null);
    // Push first: the permission request must start inside the tap.
    const pushing = offer.push ? enableWebPush() : Promise.resolve();
    const wantsEmail = offer.email && (emailChecked || !offer.push);
    try {
      await pushing;
      if (wantsEmail) await setUserSettings({ emailStreak: true, emailFreePack: true });
      declineNotifyPrompt();
      setOffer(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not enable notifications.');
    } finally {
      setBusy(false);
    }
  }

  if (!offer) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={offer.push ? 'Turn on notifications' : 'Email reminders'}
        className="w-full rounded-t-2xl bg-zinc-950 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] ring-1 ring-white/10 sm:max-w-md sm:rounded-2xl sm:pb-5"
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
          {offer.push
            ? 'Get notified when someone outbids you, buys your card or challenges you, and when your free packs are ready.'
            : 'Get an email when your daily streak is about to break, or when free packs are waiting after a day away.'}
        </p>
        {offer.push && offer.email ? (
          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl p-3 text-sm text-slate-200 ring-1 ring-inset ring-white/10">
            <input
              type="checkbox"
              checked={emailChecked}
              onChange={(event) => setEmailChecked(event.target.checked)}
              className="mt-0.5 h-4 w-4 accent-emerald-400"
            />
            <span>
              Also email me reminders
              <span className="mt-0.5 block text-xs text-slate-400">
                When my streak is about to break or free packs are waiting. Unsubscribe anytime.
              </span>
            </span>
          </label>
        ) : null}
        {error ? (
          <p role="alert" className="mt-2 text-sm text-rose-400">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          onClick={() => void accept()}
          disabled={busy}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-400 px-4 py-3 text-sm font-bold text-emerald-950 transition-transform hover:scale-[1.01] disabled:opacity-60"
        >
          <Bell className="h-4 w-4" aria-hidden />
          {offer.push ? 'Turn on notifications' : 'Email me reminders'}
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
