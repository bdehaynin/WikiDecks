/**
 * lib/pwa.ts
 * ---------------------------------------------------------------------------
 * Install-prompt store: fresh-login gating, snooze timestamps and the
 * one-shot native prompt event.
 *
 * The sheet appears once per *login*, not once per page load: sign-in stamps
 * a `sessionStorage` flag that the trigger consumes (reads and clears), and
 * dismissing stamps a 3-day `localStorage` snooze. No counters, no cleanup
 * jobs. The `beforeinstallprompt` event itself stays with the component
 * (one-shot browser event); everything here is pure (or window-guarded) and
 * unit-testable.
 */

import { isStandaloneDisplay } from './platform';

export { isStandaloneDisplay };

/** Dismissal timestamp: 3-day snooze window after either button. */
export const INSTALL_SNOOZED_AT_KEY = 'wikidecks:pwa-install-dismissed-at';

/** Fresh-login flag: set at sign-in, consumed once by the sheet trigger. */
export const FRESH_LOGIN_KEY = 'wikidecks:pwa-fresh-login';

/** Snooze window after a dismiss (matched to the reference design). */
export const INSTALL_SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;

/** On-demand sheet trigger for any component (`LandingInstallCta`, …). */
export const OPEN_INSTALL_PROMPT_EVENT = 'wikidecks:open-install-prompt';

function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private-mode quota errors must not break the banner.
  }
}

function readSession(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Private-mode quota errors must not break sign-in.
  }
}

function removeSession(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Storage already gone; nothing to clear.
  }
}

/** Stamp a fresh login so the sheet trigger fires once for this session. */
export function markFreshLogin(): void {
  if (typeof window === 'undefined') return;
  writeSession(FRESH_LOGIN_KEY, '1');
}

/**
 * Read and clear the fresh-login flag: first call after sign-in returns
 * true, every later call returns false - the entire frequency control.
 */
export function consumeFreshLogin(): boolean {
  if (typeof window === 'undefined') return false;
  const fresh = readSession(FRESH_LOGIN_KEY) === '1';
  if (fresh) removeSession(FRESH_LOGIN_KEY);
  return fresh;
}

/** True while a dismiss from the last 3 days still snoozes the sheet. */
export function isInstallPromptSnoozed(now: number = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  const stamped = Number(readLocal(INSTALL_SNOOZED_AT_KEY));
  if (!Number.isFinite(stamped) || stamped <= 0) return false;
  return now - stamped < INSTALL_SNOOZE_MS;
}

/** True once the sheet was answered on this device, however long ago. */
export function hasAnsweredInstallPrompt(): boolean {
  if (typeof window === 'undefined') return false;
  return readLocal(INSTALL_SNOOZED_AT_KEY) !== null;
}

/** Snooze the sheet for 3 days (either button dismisses). */
export function snoozeInstallPrompt(now: number = Date.now()): void {
  if (typeof window === 'undefined') return;
  writeLocal(INSTALL_SNOOZED_AT_KEY, String(now));
}

/**
 * Fired when the player steps past the last card of a pack. The
 * notifications prompt waits for it, so the ask comes right after a
 * rewarding moment instead of on page load.
 */
export const PACK_FINISHED_EVENT = 'wikidecks:pack-finished';

/**
 * Fired when a battle ends in front of the player. Someone who signed up to
 * keep the cards of a first pack may not open another one for a while.
 */
export const BATTLE_FINISHED_EVENT = 'wikidecks:battle-finished';

/** Set once the player declines the notifications prompt; it never returns. */
export const NOTIFY_DECLINED_KEY = 'wikidecks:pwa-notify-declined';

/** True once the player chose "No thanks" (they can still enable it in Settings). */
export function hasDeclinedNotifyPrompt(): boolean {
  if (typeof window === 'undefined') return false;
  return readLocal(NOTIFY_DECLINED_KEY) === '1';
}

/** Remember "No thanks" permanently. */
export function declineNotifyPrompt(): void {
  if (typeof window === 'undefined') return;
  writeLocal(NOTIFY_DECLINED_KEY, '1');
}

/** Fire the on-demand install sheet event. */
export function openInstallPrompt(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(OPEN_INSTALL_PROMPT_EVENT));
}

/**
 * Sheet visibility: signed-in, mobile, fresh login, neither snoozed nor
 * installed. Viewport size stays CSS-enforced (`lg:hidden`) so the rule is
 * resize-proof; the OS gate lives here so desktops never qualify in logic
 * either.
 */
export function shouldShowInstallSheet(input: {
  status: string;
  freshLogin: boolean;
  snoozed: boolean;
  standalone: boolean;
  mobileOs: 'android' | 'ios' | null;
  capacitorNative: boolean;
}): boolean {
  if (input.capacitorNative) return false;
  if (input.status !== 'authenticated') return false;
  if (input.standalone) return false;
  if (input.mobileOs === null) return false;
  if (!input.freshLogin) return false;
  if (input.snoozed) return false;
  return true;
}

/** The count on the installed app's icon. Browsers without one, or a plain tab, ignore it. */
export function showAppBadge(count: number): void {
  const device = navigator as Navigator & {
    setAppBadge?: (count?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  // Refused while notifications are off on some phones: the bell still counts.
  const ignore = () => {};
  if (count > 0) device.setAppBadge?.(count).catch(ignore);
  else device.clearAppBadge?.().catch(ignore);
}

/** Does `here` show what a notice pointing to `url` is about? Same page, and every detail it asked for. */
export function noticeIsSeen(url: unknown, here: URL): boolean {
  if (typeof url !== 'string' || !url.startsWith('/')) return false;
  const target = new URL(url, here.origin);
  return (
    target.pathname === here.pathname &&
    [...target.searchParams].every(([key, value]) => here.searchParams.get(key) === value)
  );
}

/**
 * Take this device's notices about the page on screen out of its tray: someone who
 * opened the app itself has answered them as surely as with a tap on the notice.
 */
export async function clearSeenNotices(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    const notices = (await registration?.getNotifications()) ?? [];
    const here = new URL(window.location.href);
    for (const notice of notices) {
      if (noticeIsSeen((notice.data as { url?: unknown } | null)?.url, here)) notice.close();
    }
  } catch {
    // Some browsers can't list them: the notice stays until the player clears it.
  }
}
