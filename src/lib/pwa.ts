/**
 * lib/pwa.ts
 * ---------------------------------------------------------------------------
 * Install-prompt logic: dismissal persistence, platform detection and
 * visibility rules.
 *
 * The `beforeinstallprompt` event itself is deliberately *not* wrapped
 * here - it is a one-shot browser event the component owns. Everything in
 * this file is pure (or window-guarded) and unit-testable.
 */

/** Dismissal flag for the post-login banner (device-local, sticky). */
export const INSTALL_DISMISSED_KEY = 'wikidecks:install-dismissed';

/** Stored dismissal: only an explicit `'1'` counts (garbage means show). */
export function parseInstallDismissed(raw: string | null | undefined): boolean {
  return raw === '1';
}

function readKey(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeKey(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private-mode quota errors must not break the banner.
  }
}

/** True once the player dismissed the banner on this device. */
export function isInstallDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  return parseInstallDismissed(readKey(INSTALL_DISMISSED_KEY));
}

/** Remember the dismissal so the banner stays gone. */
export function dismissInstallBanner(): void {
  if (typeof window === 'undefined') return;
  writeKey(INSTALL_DISMISSED_KEY, '1');
}

/** iOS Safari never fires `beforeinstallprompt`: share-menu install instead. */
export function isIosDevice(userAgent: string): boolean {
  return /iphone|ipad|ipod/i.test(userAgent);
}

/** Already running installed (standalone window or iOS fullscreen). */
export function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia('(display-mode: standalone)').matches) return true;
  } catch {
    // jsdom and old browsers: fall through to the iOS check.
  }
  return (
    typeof navigator !== 'undefined' &&
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/**
 * Banner visibility: signed-in, not dismissed, not already installed.
 * Viewport size is enforced with CSS (`lg:hidden`) rather than JS so the
 * rule stays testable and resize-proof.
 */
export function shouldShowInstallBanner(input: {
  status: string;
  dismissed: boolean;
  standalone: boolean;
}): boolean {
  return input.status === 'authenticated' && !input.dismissed && !input.standalone;
}
