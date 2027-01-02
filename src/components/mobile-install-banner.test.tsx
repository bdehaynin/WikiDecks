// @vitest-environment jsdom
/**
 * components/mobile-install-banner.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the install flow: once-per-login sheet trigger with
 * the 1.2 s delay, snooze persistence, the native prompt, the iOS and
 * in-app guide branches, and the landing CTA sharing the same modal.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  declineNotifyPrompt,
  INSTALL_SNOOZED_AT_KEY,
  markFreshLogin,
  openInstallPrompt,
  PACK_FINISHED_EVENT,
} from '@/lib/pwa';
import { LandingInstallCta, MobileInstallBanner } from './mobile-install-banner';

let sessionState: { data: unknown; status: string } = { data: null, status: 'unauthenticated' };

vi.mock('next-auth/react', () => ({
  useSession: () => sessionState,
}));

const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

function userAgent(ua: string) {
  // NOTE: no `clipboard` key - an explicit `clipboard: undefined` entry
  // breaks the stubbed navigator read in jsdom. Copy-link paths guard the
  // missing API with try/catch instead.
  vi.stubGlobal('navigator', { userAgent: ua, maxTouchPoints: 0 });
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.useFakeTimers();
  userAgent(ANDROID_UA);
  sessionState = { data: null, status: 'unauthenticated' };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function signIn() {
  sessionState = { data: { user: { id: 'u-1', username: 'Me' } }, status: 'authenticated' };
}

function showSheet() {
  signIn();
  markFreshLogin();
  render(<MobileInstallBanner />);
  // The sheet lands 1.2 s after load.
  act(() => {
    vi.advanceTimersByTime(1200);
  });
}

describe('MobileInstallBanner', () => {
  it('renders the English sheet once per login', () => {
    showSheet();
    expect(screen.getByText('Install WikiDecks')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^install$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /later/i })).toBeTruthy();
  });

  it('stays hidden without a fresh login', () => {
    signIn();
    render(<MobileInstallBanner />);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByText('Install WikiDecks')).toBeNull();
  });

  describe('for a new account, after a pack', () => {
    function finishPack() {
      act(() => {
        window.dispatchEvent(new Event(PACK_FINISHED_EVENT));
        vi.advanceTimersByTime(1200);
      });
    }

    beforeEach(() => {
      window.history.replaceState(null, '', '/pack');
      signIn();
      declineNotifyPrompt();
    });

    it('asks once the notifications question is answered', () => {
      window.localStorage.clear();
      render(<MobileInstallBanner />);
      finishPack();
      expect(screen.queryByText('Install WikiDecks')).toBeNull();
      declineNotifyPrompt();
      finishPack();
      expect(screen.getByText('Install WikiDecks')).toBeTruthy();
    });

    it('waits for the first-visit guide to be done', () => {
      const guide = document.createElement('div');
      guide.setAttribute('data-first-visit-guide', '');
      document.body.append(guide);
      render(<MobileInstallBanner />);
      finishPack();
      expect(screen.queryByText('Install WikiDecks')).toBeNull();
      guide.remove();
      finishPack();
      expect(screen.getByText('Install WikiDecks')).toBeTruthy();
    });

    it('never asks again once answered', () => {
      window.localStorage.setItem(INSTALL_SNOOZED_AT_KEY, '1');
      render(<MobileInstallBanner />);
      finishPack();
      expect(screen.queryByText('Install WikiDecks')).toBeNull();
    });
  });

  it('stays hidden for guests', () => {
    markFreshLogin();
    render(<MobileInstallBanner />);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByText('Install WikiDecks')).toBeNull();
  });

  it('stays hidden while snoozed', () => {
    signIn();
    markFreshLogin();
    window.localStorage.setItem(INSTALL_SNOOZED_AT_KEY, String(Date.now()));
    render(<MobileInstallBanner />);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByText('Install WikiDecks')).toBeNull();
  });

  it('snoozes for three days through Later and the X', () => {
    showSheet();
    fireEvent.click(screen.getByRole('button', { name: /later/i }));
    expect(window.localStorage.getItem(INSTALL_SNOOZED_AT_KEY)).toBeTruthy();
    expect(screen.queryByText('Install WikiDecks')).toBeNull();
    cleanup();

    signIn();
    markFreshLogin();
    render(<MobileInstallBanner />);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByText('Install WikiDecks')).toBeNull();
  });

  it('uses the native prompt on Android and snoozes on accept', async () => {
    showSheet();
    const prompt = vi.fn();
    const event = new Event('beforeinstallprompt');
    (event as unknown as Record<string, unknown>).prompt = prompt;
    (event as unknown as Record<string, unknown>).userChoice = Promise.resolve({
      outcome: 'accepted',
    });
    // Dispatch inside act so the capture render lands before the click
    // (fake timers strand the update between dispatch and click).
    act(() => {
      window.dispatchEvent(event);
    });
    fireEvent.click(screen.getByRole('button', { name: /^install$/i }));
    await act(async () => {});
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(INSTALL_SNOOZED_AT_KEY)).toBeTruthy();
    expect(screen.queryByText('Install WikiDecks')).toBeNull();
  });

  it('shows current Apple share-sheet and web-app instructions on modern iOS Safari', async () => {
    userAgent(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1',
    );
    showSheet();
    fireEvent.click(screen.getByRole('button', { name: /^install$/i }));
    expect(screen.getByText(/add to home screen/i)).toBeTruthy();
    expect(screen.getByText(/Page Menu/)).toBeTruthy();
    expect(screen.getByText('Open as Web App')).toBeTruthy();
    expect(screen.getByText('Edit Actions')).toBeTruthy();
  });

  it('offers a copy link in in-app browsers instead of steps', async () => {
    userAgent(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0.0.0',
    );
    showSheet();
    fireEvent.click(screen.getByRole('button', { name: /^install$/i }));
    expect(screen.getByRole('button', { name: /copy the link/i })).toBeTruthy();
    expect(screen.queryByText(/tap the aa button/i)).toBeNull();
  });
});

describe('LandingInstallCta', () => {
  it('goes straight to the steps from the button in Settings, on a computer too', () => {
    userAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0 Safari/537.36');
    signIn();
    render(<MobileInstallBanner />);
    act(() => openInstallPrompt());
    expect(screen.getByRole('dialog', { name: 'Install WikiDecks' })).toBeTruthy();
    expect(screen.getByText('install icon')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^install$/i })).toBeNull();
  });

  it('opens the install guide for visitors', () => {
    render(<LandingInstallCta />);
    fireEvent.click(screen.getByRole('button', { name: /install app/i }));
    expect(screen.getByRole('dialog', { name: /install wikidecks/i })).toBeTruthy();
  });
});
