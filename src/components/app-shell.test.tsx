// @vitest-environment jsdom
/**
 * components/app-shell.test.tsx
 * ---------------------------------------------------------------------------
 * Mobile bottom navigation: signed-in players get a fixed thumb bar with
 * Packs, Collection, Trades and Auctions links plus a More button opening
 * the compact More menu; the active destination is marked; guests see no
 * bottom bar or mobile hamburger.
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { announceUnreadMessages } from '@/lib/unread-messages-event';

import { AppShell } from './app-shell';

let currentPath = '/pack';
let sessionState: { status: string; data: unknown } = { status: 'loading', data: null };

vi.mock('next/navigation', () => ({
  usePathname: () => currentPath,
}));

vi.mock('next-auth/react', () => ({
  useSession: () => sessionState,
  signOut: vi.fn(),
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('./player-provider', () => ({
  usePlayer: () => ({ coins: 88, isLoading: false, isPro: false, refresh: vi.fn() }),
}));

vi.mock('./notification-bell', () => ({
  NotificationBell: () => <button aria-label="Notifications">Bell</button>,
}));
vi.mock('./mobile-install-banner', () => ({ MobileInstallBanner: () => null }));
vi.mock('./search-palette', () => ({
  SearchPalette: () => null,
  openSearchPalette: vi.fn(),
}));
vi.mock('./user-avatar', () => ({ UserAvatar: () => null }));
vi.mock('./wikicoin-icon', () => ({ WikicoinIcon: () => null }));
const summary = vi.hoisted(() => ({ ready: 0 }));
vi.mock('@/lib/api-client', () => ({
  getUserAvatar: vi.fn(async () => ({ avatar: null })),
  getAchievementSummary: vi.fn(async () => ({ ready: summary.ready })),
  formatNumber: (n: number) => `${n}`,
}));

function shell() {
  return render(
    <AppShell>
      <p>page body</p>
    </AppShell>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  summary.ready = 0;
  currentPath = '/pack';
  sessionState = { status: 'authenticated', data: { user: { id: 'u-1', username: 'Me' } } };
});

afterEach(() => {
  cleanup();
});

describe('AppShell top bar', () => {
  it('offers visitors a way to sign in, and only them', () => {
    currentPath = '/rewards';
    shell();
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
    cleanup();
    sessionState = { status: 'unauthenticated', data: null };
    shell();
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign up' }).getAttribute('href')).toBe('/register');
  });
});

describe('AppShell bottom navigation', () => {
  function bottomNav() {
    return within(screen.getByRole('navigation', { name: /primary/i }));
  }

  it('shows four destination links plus More for signed-in players', () => {
    shell();
    const nav = screen.getByRole('navigation', { name: /primary/i });
    expect(nav.className).toMatch(/fixed/);
    expect(nav.className).toMatch(/xl:hidden/);
    for (const label of ['Packs', 'Battle', 'Collection', 'Auctions']) {
      expect(bottomNav().getByRole('link', { name: new RegExp(`^${label}$`) })).toBeTruthy();
    }
    expect(bottomNav().getByRole('button', { name: /more navigation/i })).toBeTruthy();
  });

  it('marks the active destination', () => {
    currentPath = '/collection';
    shell();
    expect(
      bottomNav()
        .getByRole('link', { name: /^Collection$/ })
        .getAttribute('aria-current'),
    ).toBe('page');
    expect(
      bottomNav()
        .getByRole('link', { name: /^Packs$/ })
        .getAttribute('aria-current'),
    ).toBeNull();
  });

  it('highlights More on pages reached through the More menu', () => {
    for (const path of ['/guilds', '/trades', '/rewards/achievements', '/settings', '/pro']) {
      currentPath = path;
      shell();
      const more = bottomNav().getByRole('button', { name: /more navigation/i });
      expect(more.getAttribute('data-active')).toBe('true');
      expect(more.className).toMatch(/accent-text/);
      for (const label of ['Packs', 'Battle', 'Collection', 'Auctions']) {
        expect(
          bottomNav()
            .getByRole('link', { name: new RegExp(`^${label}$`) })
            .getAttribute('aria-current'),
        ).toBeNull();
      }
      cleanup();
    }
  });

  it('leaves More plain on a bottom-tab destination or an unrelated page', () => {
    for (const path of ['/battle/abc', '/card/123', '/progamer']) {
      currentPath = path;
      shell();
      const more = bottomNav().getByRole('button', { name: /more navigation/i });
      expect(more.getAttribute('data-active')).toBeNull();
      cleanup();
    }
  });

  it('keeps the footer disclaimer above the fixed compact navigation', () => {
    shell();
    const disclaimer = screen.getByText(/Card data derived from/);
    const footer = disclaimer.closest('footer');
    expect(footer?.className).toMatch(/pb-\[calc\(5\.5rem\+env\(safe-area-inset-bottom\)\)\]/);
    expect(footer?.className).toMatch(/xl:pb-8/);
  });

  it('opens the compact overflow menu from More without duplicating tab destinations', () => {
    shell();
    expect(screen.queryByRole('dialog', { name: /more navigation/i })).toBeNull();
    fireEvent.click(bottomNav().getByRole('button', { name: /more navigation/i }));
    const menu = screen.getByRole('dialog', { name: /more navigation/i });
    const links = within(menu).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/rewards',
      '/catalog',
      '/trades',
      '/guilds',
      '/friends',
      '/messages',
      '/profile',
      '/settings',
      '/pro',
    ]);
    // Eight links need no headings: most of them would name a single link.
    expect(menu.querySelector('nav p')).toBeNull();
  });

  it('fits the More destinations in one compact column with no sign-out action, scrolling the panel itself if it runs short on height', () => {
    shell();
    fireEvent.click(bottomNav().getByRole('button', { name: /more navigation/i }));
    const menu = screen.getByRole('dialog', { name: /more navigation/i });
    const menuNav = within(menu).getByRole('navigation', { name: 'Main' });
    expect(menuNav.className).toMatch(/flex-col/);
    expect(menuNav.className).not.toMatch(/grid-cols-2/);
    // The nav list itself never scrolls - its *panel* (parentElement) does,
    // via `overflow-y-auto` plus a `max-h-*` cap, so a short landscape
    // viewport can still reach every destination instead of clipping them
    // with no way to scroll (a real bug this regresses against).
    expect(menuNav.className).not.toMatch(/overflow-y-auto/);
    expect(menuNav.parentElement?.className).toMatch(/overflow-y-auto/);
    expect(menuNav.parentElement?.className).toMatch(/max-h-/);
    expect(within(menuNav).getByRole('link', { name: 'Profile' }).className).toMatch(/min-h-11/);
    expect(within(menu).getAllByRole('link')).toHaveLength(9);

    expect(within(menu).getByRole('link', { name: /go pro/i })).toBeTruthy();
    expect(within(menu).queryByRole('button', { name: 'Sign out' })).toBeNull();
  });

  it('keeps sign out out of the sidebar account control', () => {
    shell();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  });

  it('does not show a duplicate hamburger control in the mobile top bar', () => {
    shell();
    expect(screen.queryByRole('button', { name: /open navigation/i })).toBeNull();
  });

  it('mounts only one notification control with the mobile drawer open or closed', () => {
    shell();
    expect(screen.getAllByRole('button', { name: 'Notifications' })).toHaveLength(1);
    fireEvent.click(bottomNav().getByRole('button', { name: /more navigation/i }));
    expect(screen.getAllByRole('button', { name: 'Notifications' })).toHaveLength(1);
    expect(
      within(screen.getByRole('dialog', { name: /more navigation/i })).getByRole('link', {
        name: 'Profile',
      }),
    ).toBeTruthy();
  });

  it('hides the bottom bar from guests', () => {
    sessionState = { status: 'unauthenticated', data: null };
    currentPath = '/login';
    shell();
    expect(screen.queryByRole('navigation', { name: /primary/i })).toBeNull();
  });

  it.each(['/', '/login', '/register'])(
    'keeps %s free of site navigation for guests and while loading',
    (path) => {
      currentPath = path;
      sessionState = { status: 'loading', data: null };
      const view = shell();
      expect(screen.queryByRole('navigation')).toBeNull();
      expect(screen.queryByRole('button', { name: /search people/i })).toBeNull();
      sessionState = { status: 'unauthenticated', data: null };
      view.rerender(
        <AppShell>
          <p>page body</p>
        </AppShell>,
      );
      expect(screen.queryByRole('navigation')).toBeNull();
      expect(screen.getByText('page body')).toBeTruthy();
    },
  );
});

describe('AppShell on a tablet', () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 768px'),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  });

  it('puts most destinations in the bar and only the others behind More', () => {
    currentPath = '/guilds';
    shell();
    const nav = within(screen.getByRole('navigation', { name: /primary/i }));
    expect(nav.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/pack',
      '/battle',
      '/rewards',
      '/collection',
      '/catalog',
      '/trades',
      '/auctions',
      '/guilds',
      '/friends',
      '/messages',
    ]);
    expect(nav.getByRole('link', { name: 'Guilds' }).getAttribute('aria-current')).toBe('page');
    const more = nav.getByRole('button', { name: /more navigation/i });
    expect(more.getAttribute('data-active')).toBeNull();
    fireEvent.click(more);
    const menu = screen.getByRole('dialog', { name: /more navigation/i });
    expect(
      within(menu)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/profile', '/settings', '/pro']);
  });
});

describe('AppShell messages badge', () => {
  afterEach(() => act(() => announceUnreadMessages(0)));

  it('marks More and the Messages link, not Friends, when messages wait', () => {
    shell();
    act(() => announceUnreadMessages(2));
    const nav = within(screen.getByRole('navigation', { name: /primary/i }));
    expect(nav.getByTestId('more-rewards-dot')).toBeTruthy();
    fireEvent.click(nav.getByRole('button', { name: /more navigation/i }));
    const menu = within(screen.getByRole('dialog', { name: /more navigation/i }));
    expect(menu.getByRole('link', { name: 'Messages, unread' })).toBeTruthy();
    expect(menu.getByRole('link', { name: 'Friends' })).toBeTruthy();
  });
});

describe('AppShell rewards badge', () => {
  it('marks More and the Rewards link when rewards wait to be claimed', async () => {
    summary.ready = 3;
    shell();
    const nav = within(screen.getByRole('navigation', { name: /primary/i }));
    await waitFor(() => expect(nav.getByTestId('more-rewards-dot')).toBeTruthy());

    fireEvent.click(nav.getByRole('button', { name: /more navigation/i }));
    const menu = screen.getByRole('dialog', { name: /more navigation/i });
    expect(within(menu).getByRole('link', { name: /rewards, 3 rewards ready/i })).toBeTruthy();
  });

  it('shows no badge when nothing waits', async () => {
    shell();
    await waitFor(() => expect(screen.getByText('page body')).toBeTruthy());
    expect(screen.queryByTestId('more-rewards-dot')).toBeNull();
  });
});
