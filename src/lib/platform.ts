/**
 * lib/platform.ts
 * ---------------------------------------------------------------------------
 * Mobile platform detection for the install flow: five small predicates over
 * `navigator` (and `window` for the native shell), no dependencies, no I/O.
 *
 * Everything here is pure given an explicit user agent (and touch-point
 * count), so the iPadOS trap and the in-app-webview list are unit-testable
 * without stubbing globals. Callers pass the live values at the edge.
 */

/** True inside a Capacitor native shell (already "installed" - never prompt). */
export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const cap = (window as unknown as Record<string, unknown>).Capacitor as
      { isNativePlatform?: () => boolean } | undefined;
    return cap?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

/** Already running installed (standalone window or legacy iOS fullscreen). */
export function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia('(display-mode: standalone)').matches) return true;
    if (window.matchMedia('(display-mode: fullscreen)').matches) return true;
  } catch {
    // jsdom and old browsers: fall through to the iOS check.
  }
  return (
    typeof navigator !== 'undefined' &&
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export type MobileOs = 'android' | 'ios';

/**
 * Mobile OS from the user agent, or null on desktop.
 *
 * The iPadOS 13+ trap: iPads report a desktop `Macintosh` Safari UA, so the
 * touch-point count is the only thing separating them from a real Mac -
 * miss it and every iPad gets desktop instructions.
 */
export function getMobileOs(userAgent: string, maxTouchPoints = 0): MobileOs | null {
  if (/android/i.test(userAgent)) return 'android';
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'ios';
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'ios';
  return null;
}

/**
 * iPhone Safari major version, or null when it cannot be the Safari flow:
 * non-iPhones, in-app browsers (Chrome/Firefox/Edge/Opera on iOS all use
 * WebKit but only Safari's menu layout matches the guide steps).
 */
export function getIphoneSafariVersion(userAgent: string): number | null {
  if (!/iPhone|iPod/i.test(userAgent)) return null;
  if (/CriOS|FxiOS|EdgiOS|OPiOS/i.test(userAgent)) return null;
  const version = Number(/Version\/(\d+)/.exec(userAgent)?.[1]);
  return Number.isFinite(version) && version > 0 ? version : null;
}

const IN_APP_BROWSER_PATTERN =
  /FBAN|FBAV|FB_IAB|Instagram|TikTok|musical_ly|BytedanceWebview|Snapchat|Twitter|LinkedInApp|Line\/|Pinterest|MicroMessenger|KAKAOTALK|; wv\)/i;

/**
 * True inside Instagram/TikTok/Line-style in-app webviews (and Android
 * WebViews), which cannot install a PWA at all - show "copy the link",
 * never install steps. On an iPhone every real browser calls itself Safari too;
 * the pages that Reddit and others open inside themselves do not. Nor does a site
 * opened from the home screen, which is no app's browser.
 */
export function isInAppBrowser(userAgent: string): boolean {
  if (IN_APP_BROWSER_PATTERN.test(userAgent)) return true;
  return (
    /iPhone|iPad|iPod/.test(userAgent) && !/Safari\//.test(userAgent) && !isStandaloneDisplay()
  );
}
