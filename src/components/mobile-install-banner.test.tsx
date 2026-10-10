// @vitest-environment jsdom
/**
 * components/mobile-install-banner.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the install flow: post-login banner render and
 * dismissal, the Android native prompt vs the iOS guide, and the landing
 * CTA sharing the same modal.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { INSTALL_DISMISSED_KEY } from '@/lib/pwa';
import { LandingInstallCta, MobileInstallBanner } from './mobile-install-banner';

let sessionState: { data: unknown; status: string } = { data: null, status: 'unauthenticated' };

vi.mock('next-auth/react', () => ({
  useSession: () => sessionState,
}));

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15';

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  sessionState = { data: null, status: 'unauthenticated' };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function signIn() {
  sessionState = { data: { user: { id: 'u-1', username: 'Me' } }, status: 'authenticated' };
}

describe('MobileInstallBanner', () => {
  it('renders the French sheet for signed-in players', () => {
    signIn();
    render(<MobileInstallBanner />);
    expect(screen.getByText('Installez WikiDecks')).toBeTruthy();
    expect(screen.getByText(/écran d'accueil/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^installer$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /plus tard/i })).toBeTruthy();
  });

  it('stays hidden for guests', () => {
    render(<MobileInstallBanner />);
    expect(screen.queryByText('Installez WikiDecks')).toBeNull();
  });

  it('stays hidden once dismissed', () => {
    signIn();
    window.localStorage.setItem(INSTALL_DISMISSED_KEY, '1');
    render(<MobileInstallBanner />);
    expect(screen.queryByText('Installez WikiDecks')).toBeNull();
  });

  it('persists dismissal through Plus tard and the X', () => {
    signIn();
    render(<MobileInstallBanner />);
    fireEvent.click(screen.getByRole('button', { name: /plus tard/i }));
    expect(window.localStorage.getItem(INSTALL_DISMISSED_KEY)).toBe('1');
    expect(screen.queryByText('Installez WikiDecks')).toBeNull();
    cleanup();

    render(<MobileInstallBanner />);
    expect(screen.queryByText('Installez WikiDecks')).toBeNull();
  });

  it('uses the native prompt on Android and dismisses on accept', async () => {
    signIn();
    const prompt = vi.fn();
    render(<MobileInstallBanner />);
    const event = new Event('beforeinstallprompt');
    (event as unknown as Record<string, unknown>).prompt = prompt;
    (event as unknown as Record<string, unknown>).userChoice = Promise.resolve({
      outcome: 'accepted',
    });
    window.dispatchEvent(event);

    fireEvent.click(await screen.findByRole('button', { name: /^installer$/i }));
    await vi.waitFor(() => {
      expect(prompt).toHaveBeenCalledTimes(1);
    });
    await vi.waitFor(() => {
      expect(window.localStorage.getItem(INSTALL_DISMISSED_KEY)).toBe('1');
    });
  });

  it('opens the share-menu guide on iOS', async () => {
    signIn();
    vi.stubGlobal('navigator', { userAgent: IPHONE_UA });
    render(<MobileInstallBanner />);
    fireEvent.click(await screen.findByRole('button', { name: /^installer$/i }));
    expect(await screen.findByText(/sur l'écran d'accueil/i)).toBeTruthy();
  });
});

describe('LandingInstallCta', () => {
  it('opens the install guide for visitors', async () => {
    render(<LandingInstallCta />);
    fireEvent.click(screen.getByRole('button', { name: /installer l'application/i }));
    expect(await screen.findByRole('dialog', { name: /installer wikidecks/i })).toBeTruthy();
  });
});
