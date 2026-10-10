/**
 * lib/pwa.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for install-prompt logic: dismissal parsing, iOS detection,
 * standalone detection and the banner visibility matrix.
 */

import { describe, expect, it } from 'vitest';

import { isIosDevice, parseInstallDismissed, shouldShowInstallBanner } from './pwa';

describe('parseInstallDismissed', () => {
  it('honours only an explicit dismissal', () => {
    expect(parseInstallDismissed('1')).toBe(true);
    expect(parseInstallDismissed(null)).toBe(false);
    expect(parseInstallDismissed(undefined)).toBe(false);
    expect(parseInstallDismissed('0')).toBe(false);
    expect(parseInstallDismissed('yes')).toBe(false);
  });
});

describe('isIosDevice', () => {
  it('spots iPhones, iPads and iPods', () => {
    expect(
      isIosDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15'),
    ).toBe(true);
    expect(isIosDevice('Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X)')).toBe(true);
    expect(isIosDevice('Mozilla/5.0 (iPod touch; CPU iPhone OS 15_0 like Mac OS X)')).toBe(true);
  });

  it('leaves Android and desktop alone', () => {
    expect(
      isIosDevice(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36',
      ),
    ).toBe(false);
    expect(isIosDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(false);
    expect(isIosDevice('')).toBe(false);
  });
});

describe('shouldShowInstallBanner', () => {
  it('shows for signed-in, un-dismissed, browser-run players', () => {
    expect(
      shouldShowInstallBanner({ status: 'authenticated', dismissed: false, standalone: false }),
    ).toBe(true);
  });

  it('hides for guests, the dismissed and the already-installed', () => {
    expect(
      shouldShowInstallBanner({ status: 'unauthenticated', dismissed: false, standalone: false }),
    ).toBe(false);
    expect(
      shouldShowInstallBanner({ status: 'loading', dismissed: false, standalone: false }),
    ).toBe(false);
    expect(
      shouldShowInstallBanner({ status: 'authenticated', dismissed: true, standalone: false }),
    ).toBe(false);
    expect(
      shouldShowInstallBanner({ status: 'authenticated', dismissed: false, standalone: true }),
    ).toBe(false);
  });
});
