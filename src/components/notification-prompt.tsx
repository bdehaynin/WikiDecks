'use client';

/**
 * components/notification-prompt.tsx
 * ---------------------------------------------------------------------------
 * The one-time "Never miss a thing" sheet. It offers push notifications on
 * this device and, for players who have not turned them on, the streak and
 * free-pack reminder emails.
 *
 * It appears at one of three moments, never on a cold page load:
 * - Right after the player finishes a pack (`PACK_FINISHED_EVENT`), on any
 *   device: for a new player that is their first pack, the moment the game
 *   has just paid off. It shows on the Packs page only, and leaves players who
 *   still follow the first-visit guide alone until a later pack.
 * - After a battle that ended in front of the player (`BATTLE_FINISHED_EVENT`),
 *   once they have left its page.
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

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSession } from 'next-auth/react';
import { Bell, X } from 'lucide-react';

import { getUserSettings, setUserSettings } from '@/lib/api-client';
import {
  BATTLE_FINISHED_EVENT,
  declineNotifyPrompt,
  hasDeclinedNotifyPrompt,
  isStandaloneDisplay,
  PACK_FINISHED_EVENT,
} from '@/lib/pwa';
import { getMobileOs, isCapacitorNative } from '@/lib/platform';
import { enableWebPush, getWebPushState, supportsWebPush } from '@/lib/web-push';
import { playerIsWriting } from '@/lib/writing';

import { useDialogControls } from './use-dialog-controls';

/** What has just happened when the offer is made. */
type Moment = 'pack' | 'battle' | 'installed';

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
function playerIsBusy(moment: Moment): boolean {
  const path = window.location.pathname;
  return (
    path.startsWith('/battle/') ||
    (moment === 'pack' && path !== '/pack') ||
    document.querySelector(
      '[role="dialog"], [data-first-visit-guide], [data-packs-unlocked], [data-pack-reveal]',
    ) !== null ||
    playerIsWriting()
  );
}

export function NotificationPrompt() {
  const { status } = useSession();
  const [offer, setOffer] = useState<Offer | null>(null);
  const [emailChecked, setEmailChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const checking = useRef(false);

  const check = useCallback(async (moment: Moment) => {
    if (checking.current || hasDeclinedNotifyPrompt()) return;
    checking.current = true;
    try {
      const [push, email] = await Promise.all([pushOffered(), emailOffered()]);
      // The installed-app moment is about push; email alone waits for a pack or a battle.
      if (!push && !(email && moment !== 'installed')) return;
      // One window at a time: wait for the install banner, the guide or a card to close.
      while (playerIsBusy(moment)) {
        // A newcomer has a guide to follow: the next finished pack is soon enough.
        // So is it for a player whose new packs are just appearing.
        if (
          moment === 'pack' &&
          document.querySelector('[data-first-visit-guide], [data-packs-unlocked]')
        ) {
          return;
        }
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
    const timer = window.setTimeout(() => void check('installed'), 1500);
    return () => window.clearTimeout(timer);
  }, [status, check]);

  // Any device: offer after the player finishes a pack or a battle.
  useEffect(() => {
    if (status !== 'authenticated' || isCapacitorNative()) return;
    let timer: number | undefined;
    const offerAfter = (moment: Moment) => () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void check(moment), 1200);
    };
    const onPackFinished = offerAfter('pack');
    const onBattleFinished = offerAfter('battle');
    window.addEventListener(PACK_FINISHED_EVENT, onPackFinished);
    window.addEventListener(BATTLE_FINISHED_EVENT, onBattleFinished);
    return () => {
      window.removeEventListener(PACK_FINISHED_EVENT, onPackFinished);
      window.removeEventListener(BATTLE_FINISHED_EVENT, onBattleFinished);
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
    <PromptSheet label={offer.push ? 'Turn on notifications' : 'Email reminders'} onClose={dismiss}>
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-500/15 ring-1 ring-inset ring-blue-500/40"
        >
          <Bell className="h-5 w-5 text-blue-700 dark:text-blue-300" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
            Notifications
          </span>
          <span className="block text-lg font-bold text-ink">Never miss a thing</span>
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
      <p className="mt-3 text-sm leading-relaxed text-ink-muted">
        {offer.push
          ? 'Get notified when a friend sends you a trade or a challenge, when someone outbids you or buys your card, and when your free packs are ready.'
          : 'Get an email when your daily streak is about to break, or when free packs are waiting after a day away.'}
      </p>
      {offer.push && offer.email ? (
        <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl p-3 text-sm text-ink ring-1 ring-inset ring-[var(--border2)]">
          <input
            type="checkbox"
            checked={emailChecked}
            onChange={(event) => setEmailChecked(event.target.checked)}
            className="mt-0.5 h-4 w-4 accent-blue-600"
          />
          <span>
            Also email me reminders
            <span className="mt-0.5 block text-xs text-ink-muted">
              When my streak is about to break or free packs are waiting. Unsubscribe anytime.
            </span>
          </span>
        </label>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-300">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        onClick={() => void accept()}
        disabled={busy}
        className="btn-primary mt-4 flex w-full items-center justify-center gap-2 py-3"
      >
        <Bell className="h-4 w-4" aria-hidden />
        {offer.push ? 'Turn on notifications' : 'Email me reminders'}
      </button>
      <button
        type="button"
        onClick={dismiss}
        className="mt-2 w-full rounded-xl px-4 py-3 text-sm font-semibold text-ink ring-1 ring-inset ring-[var(--border2)] transition-colors hover:bg-black/5 dark:hover:bg-white/5"
      >
        No thanks
      </button>
    </PromptSheet>
  );
}

function PromptSheet({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useDialogControls(panel, onClose);
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="w-full rounded-t-2xl bg-[var(--panel-solid)] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] ring-1 ring-[var(--border2)] sm:max-w-md sm:rounded-2xl sm:pb-5"
      >
        {children}
      </div>
    </div>
  );
}
