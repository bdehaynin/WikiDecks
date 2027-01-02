// @vitest-environment jsdom
/**
 * lib/pwa.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the install-prompt store: fresh-login consumption (once per
 * login, never per page load), the 3-day snooze window, and the sheet
 * visibility matrix.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearSeenNotices,
  consumeFreshLogin,
  INSTALL_SNOOZED_AT_KEY,
  isInstallPromptSnoozed,
  markFreshLogin,
  noticeIsSeen,
  shouldShowInstallSheet,
  snoozeInstallPrompt,
} from './pwa';

const DAY_MS = 24 * 60 * 60 * 1000;

function sheet(overrides: Record<string, unknown> = {}) {
  return {
    status: 'authenticated',
    freshLogin: true,
    snoozed: false,
    standalone: false,
    mobileOs: 'ios' as const,
    capacitorNative: false,
    ...overrides,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.useRealTimers();
});

describe('consumeFreshLogin', () => {
  it('fires once per login, then stays quiet', () => {
    expect(consumeFreshLogin()).toBe(false);
    markFreshLogin();
    expect(consumeFreshLogin()).toBe(true);
    expect(consumeFreshLogin()).toBe(false);
  });
});

describe('install snooze', () => {
  it('snoozes for three days from the dismiss stamp', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    expect(isInstallPromptSnoozed()).toBe(false);
    snoozeInstallPrompt();
    expect(window.localStorage.getItem(INSTALL_SNOOZED_AT_KEY)).toBe('1000000');
    expect(isInstallPromptSnoozed()).toBe(true);
    expect(isInstallPromptSnoozed(1_000_000 + 3 * DAY_MS - 1)).toBe(true);
    expect(isInstallPromptSnoozed(1_000_000 + 3 * DAY_MS)).toBe(false);
  });

  it('ignores garbage stamps', () => {
    window.localStorage.setItem(INSTALL_SNOOZED_AT_KEY, 'not-a-time');
    expect(isInstallPromptSnoozed()).toBe(false);
  });
});

describe('shouldShowInstallSheet', () => {
  it('shows on a fresh mobile login', () => {
    expect(shouldShowInstallSheet(sheet())).toBe(true);
    expect(shouldShowInstallSheet(sheet({ mobileOs: 'android' }))).toBe(true);
  });

  it('hides for guests, stale sessions, snoozes and installs', () => {
    expect(shouldShowInstallSheet(sheet({ status: 'unauthenticated' }))).toBe(false);
    expect(shouldShowInstallSheet(sheet({ status: 'loading' }))).toBe(false);
    expect(shouldShowInstallSheet(sheet({ freshLogin: false }))).toBe(false);
    expect(shouldShowInstallSheet(sheet({ snoozed: true }))).toBe(false);
    expect(shouldShowInstallSheet(sheet({ standalone: true }))).toBe(false);
  });

  it('never prompts on desktop or inside the native shell', () => {
    expect(shouldShowInstallSheet(sheet({ mobileOs: null }))).toBe(false);
    expect(shouldShowInstallSheet(sheet({ capacitorNative: true }))).toBe(false);
  });
});

describe('notices of the page on screen', () => {
  const here = new URL('https://wikidecks.example/messages?with=anna');

  it('counts as seen on its own page, with every detail it asked for', () => {
    expect(noticeIsSeen('/messages?with=anna', here)).toBe(true);
    expect(noticeIsSeen('/messages', here)).toBe(true);
    expect(noticeIsSeen('/messages?with=bob', here)).toBe(false);
    expect(noticeIsSeen('/trades', here)).toBe(false);
    expect(noticeIsSeen('//messages?with=anna', here)).toBe(false);
    expect(noticeIsSeen(undefined, here)).toBe(false);
  });

  it('leaves the tray once its page is open, and the others stay', async () => {
    window.history.replaceState(null, '', '/battle/b1');
    const turn = { data: { url: '/battle/b1' }, close: vi.fn() };
    const other = { data: { url: '/battle/b2' }, close: vi.fn() };
    const bare = { data: null, close: vi.fn() };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: async () => ({ getNotifications: async () => [turn, other, bare] }),
      },
    });
    await clearSeenNotices();
    expect(turn.close).toHaveBeenCalledOnce();
    expect(other.close).not.toHaveBeenCalled();
    expect(bare.close).not.toHaveBeenCalled();
  });

  it('says nothing on a browser without them', async () => {
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: undefined });
    await expect(clearSeenNotices()).resolves.toBeUndefined();
  });
});
