/**
 * lib/platform.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for mobile platform detection: the Capacitor guard, the
 * iPadOS-as-desktop trap, iPhone Safari version gating (with the in-app
 * browser exclusion list) and the in-app-webview list.
 */

import { describe, expect, it, vi } from 'vitest';

import {
  getIphoneSafariVersion,
  getMobileOs,
  isCapacitorNative,
  isInAppBrowser,
  isStandaloneDisplay,
} from './platform';

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const IPHONE_IN_AN_APP =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const DESKTOP_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const IPAD_DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

describe('getMobileOs', () => {
  it('spots Android and iPhone', () => {
    expect(getMobileOs(ANDROID_CHROME)).toBe('android');
    expect(getMobileOs(IPHONE_SAFARI)).toBe('ios');
  });

  it('catches iPads disguised as desktop Safari via touch points', () => {
    expect(getMobileOs(IPAD_DESKTOP_UA, 5)).toBe('ios');
    // Same UA on a real Mac (no touch points) stays desktop.
    expect(getMobileOs(IPAD_DESKTOP_UA, 0)).toBeNull();
    expect(getMobileOs(DESKTOP_MAC, 0)).toBeNull();
  });

  it('returns null for desktop and empty input', () => {
    expect(getMobileOs(DESKTOP_MAC)).toBeNull();
    expect(getMobileOs('')).toBeNull();
  });
});

describe('getIphoneSafariVersion', () => {
  it('reads the major Safari version on iPhones', () => {
    expect(getIphoneSafariVersion(IPHONE_SAFARI)).toBe(17);
  });

  it('returns null off iPhone Safari', () => {
    expect(getIphoneSafariVersion(ANDROID_CHROME)).toBeNull();
    expect(getIphoneSafariVersion(DESKTOP_MAC)).toBeNull();
    // Chrome on iOS uses WebKit but a different menu layout.
    expect(
      getIphoneSafariVersion(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1',
      ),
    ).toBeNull();
    expect(getIphoneSafariVersion('')).toBeNull();
  });
});

describe('isInAppBrowser', () => {
  it.each([
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0.0.0',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36 TikTok/30.1.2',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120 Mobile Safari/537.36 Line/14.0.0',
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36; wv)',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50 NetType/WIFI',
    // A page opened inside an app that does not give its name.
    IPHONE_IN_AN_APP,
  ])('flags %s', (ua) => {
    expect(isInAppBrowser(ua)).toBe(true);
  });

  it('leaves the game opened from the home screen alone', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }), navigator: {} });
    try {
      expect(isInAppBrowser(IPHONE_IN_AN_APP)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('leaves real browsers alone', () => {
    expect(
      isInAppBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1',
      ),
    ).toBe(false);
    expect(isInAppBrowser(IPHONE_SAFARI)).toBe(false);
    expect(isInAppBrowser(ANDROID_CHROME)).toBe(false);
    expect(isInAppBrowser(DESKTOP_MAC)).toBe(false);
    expect(isInAppBrowser('')).toBe(false);
  });
});

describe('isCapacitorNative and isStandaloneDisplay', () => {
  it('stays false without the native shell or install state', () => {
    expect(isCapacitorNative()).toBe(false);
    expect(isStandaloneDisplay()).toBe(false);
  });
});
