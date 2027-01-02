// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SettingsView } from './settings-view';

vi.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { id: 'u1', username: 'Grace', email: 'g@example.com' } },
    status: 'authenticated',
    update: vi.fn(),
  }),
  signOut: vi.fn(),
}));
vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...props}>{children}</a>
  ),
}));
vi.mock('./player-provider', () => ({
  usePlayer: () => ({ coins: 10, tier: 'FREE', isPro: false, refresh: vi.fn() }),
}));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));
vi.mock('./pro-daily-pack-panel', () => ({ ProDailyPackPanel: () => null }));
vi.mock('@/components/pro-daily-pack-panel', () => ({ ProDailyPackPanel: () => null }));
vi.mock('@/components/settings-account-controls', () => ({
  ContentPreferences: () => null,
  UsernameEditor: () => null,
  NotificationSettings: () => null,
  EmailSettings: () => null,
  PrivacySettings: () => null,
  AppearanceSwitch: () => null,
  SeasonalThemeSwitch: () => null,
}));
vi.mock('@/lib/web-push', () => ({ detachWebPushBeforeSignOut: vi.fn() }));
vi.mock('@/lib/api-client', () => ({
  getAccount: vi.fn(async () => ({})),
  startCheckout: vi.fn(),
  openBillingPortal: vi.fn(),
  getCoinHistory: vi.fn(async () => ({ lines: [], before: null })),
  deleteAccount: vi.fn(),
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
}));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('SettingsView', () => {
  it('no longer offers pack opening cosmetics or the play mat picker', () => {
    render(<SettingsView />);
    expect(screen.queryByText(/pack opening cosmetics/i)).toBeNull();
    expect(screen.queryByRole('group', { name: /play mat/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /full shop/i })).toBeNull();
  });

  it('hides the email in streaming mode', () => {
    render(<SettingsView />);
    expect(screen.getByText('g@example.com')).toBeTruthy();
    cleanup();
    window.localStorage.setItem('wikidecks:streaming', 'on');
    render(<SettingsView />);
    expect(screen.queryByText(/g@example/)).toBeNull();
    expect(screen.getByText('Hidden')).toBeTruthy();
    window.localStorage.clear();
  });

  it('opens the WikiCoins history from the store', async () => {
    render(<SettingsView />);
    fireEvent.click(screen.getByRole('button', { name: 'Your history' }));
    expect(await screen.findByRole('dialog', { name: 'WikiCoins history' })).toBeTruthy();
    expect(await screen.findByText(/nothing yet/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('puts the player settings before the shop', () => {
    render(<SettingsView />);
    const names = screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'));
    expect(names.indexOf('Appearance and sound')).toBeLessThan(names.indexOf('Your PRO plan'));
  });

  it('keeps the danger zone heading on its own line above the delete button', () => {
    render(<SettingsView />);
    const zone = screen.getByRole('region', { name: 'Danger zone' });
    const heading = zone.querySelector('h2')!;
    // inline-flex would sit the heading beside the button on one line
    expect(heading.className).toContain('flex');
    expect(heading.className).not.toContain('inline-flex');
    expect(screen.getByRole('button', { name: /delete account/i })).toBeTruthy();
  });

  it('keeps Sign out a plain button next to the account, away from the danger zone', () => {
    render(<SettingsView />);
    const signOut = screen.getByRole('button', { name: /^sign out$/i });
    expect(signOut.closest('[aria-label="Session"]')).toBeTruthy();
    expect(signOut.className).toContain('btn-ghost');
    expect(signOut.className).not.toContain('red');
  });

  it('names its parts with headings, without a row of section links', () => {
    render(<SettingsView />);
    for (const name of ['Account', 'Preferences', 'PRO and WikiCoins', 'More']) {
      expect(screen.getByRole('heading', { name })).toBeTruthy();
    }
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});
