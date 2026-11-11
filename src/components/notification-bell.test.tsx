// @vitest-environment jsdom
/**
 * components/notification-bell.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the sidebar bell entry.
 *
 * The feed is mocked; what this pins is the sidebar contract - the nav row
 * renders the label with a live unread badge, and opening it lists duel
 * challenges, friend requests and room invites.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NotificationBell } from './notification-bell';

let currentPath: string | null = '/collection';

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'u-me', username: 'Me' } }, status: 'authenticated' }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => currentPath,
}));

vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: () => {} }) }));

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

vi.mock('@/lib/api-client', () => ({
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
  getNotifications: vi.fn(),
}));

import { getNotifications } from '@/lib/api-client';

const mockedFeed = vi.mocked(getNotifications);

const now = new Date().toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  currentPath = '/collection';
  mockedFeed.mockResolvedValue({
    notifications: [
      {
        id: 'duel:1',
        kind: 'duel_challenge',
        title: 'Duel challenge from Rival',
        detail: 'Field your 3-card deck to accept.',
        href: '/duels',
        createdAt: now,
      },
      {
        id: 'room:2',
        kind: 'room_invite',
        title: 'Battle room invite from Host',
        detail: 'Lobby WK-89A2 is waiting for a seat.',
        href: '/duels',
        createdAt: now,
      },
    ],
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('NotificationBell sidebar entry', () => {
  it('renders the label with the live unread badge', async () => {
    render(<NotificationBell layout="nav" />);
    const trigger = await screen.findByRole('button', { name: /notifications, 2 unread/i });
    expect(trigger.textContent).toContain('Notifications');
    expect(trigger.textContent).toContain('2');
  });

  it('opens the panel listing challenges and invites', async () => {
    render(<NotificationBell layout="nav" />);
    fireEvent.click(await screen.findByRole('button', { name: /notifications/i }));
    expect(await screen.findByText('Duel challenge from Rival')).toBeTruthy();
    expect(await screen.findByText('Battle room invite from Host')).toBeTruthy();
  });

  it('hides the badge once everything is seen', async () => {
    window.localStorage.setItem(
      'wikidecks:notifications-seen',
      new Date(Date.now() + 60_000).toISOString(),
    );
    render(<NotificationBell layout="nav" />);
    const trigger = await screen.findByRole('button', { name: 'Notifications' });
    expect(trigger.textContent).not.toMatch(/[0-9]/);
  });
});

describe('NotificationBell polling cadence', () => {
  it('polls every 5s on the trading floor', async () => {
    vi.useFakeTimers();
    currentPath = '/auctions';
    render(<NotificationBell layout="nav" />);
    await act(async () => {});
    expect(screen.getByRole('button', { name: /notifications/i })).toBeTruthy();
    expect(mockedFeed).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(mockedFeed).toHaveBeenCalledTimes(4);
  });

  it('polls every 45s away from auctions', async () => {
    vi.useFakeTimers();
    currentPath = '/collection';
    render(<NotificationBell layout="nav" />);
    await act(async () => {});
    expect(screen.getByRole('button', { name: /notifications/i })).toBeTruthy();
    expect(mockedFeed).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(44_000);
    });
    expect(mockedFeed).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(mockedFeed).toHaveBeenCalledTimes(2);
  });

  it('restores the standard interval when navigating away', async () => {
    vi.useFakeTimers();
    currentPath = '/auctions';
    const { rerender } = render(<NotificationBell layout="nav" />);
    await act(async () => {});
    expect(screen.getByRole('button', { name: /notifications/i })).toBeTruthy();
    expect(mockedFeed).toHaveBeenCalledTimes(1);
    currentPath = '/collection';
    rerender(<NotificationBell layout="nav" />);
    await act(async () => {});
    // Arrival refetches once, then the 45s cadence owns it.
    expect(mockedFeed).toHaveBeenCalledTimes(2);
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    expect(mockedFeed).toHaveBeenCalledTimes(2);
  });

  it('skips ticks while the tab is hidden', async () => {
    vi.useFakeTimers();
    currentPath = '/auctions';
    render(<NotificationBell layout="nav" />);
    await act(async () => {});
    expect(screen.getByRole('button', { name: /notifications/i })).toBeTruthy();
    expect(mockedFeed).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    try {
      await act(async () => {
        vi.advanceTimersByTime(15_000);
      });
      expect(mockedFeed).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    }
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(mockedFeed).toHaveBeenCalledTimes(2);
  });

  it('does not overlap slow feed requests and refreshes when a visible tab returns', async () => {
    vi.useFakeTimers();
    currentPath = '/auctions';
    let finish!: (value: { notifications: [] }) => void;
    mockedFeed.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    render(<NotificationBell />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(mockedFeed).toHaveBeenCalledTimes(1);
    await act(async () => finish({ notifications: [] }));
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(mockedFeed).toHaveBeenCalledTimes(2);
  });
});

describe('NotificationBell compact panel', () => {
  it('opens a narrow, height-capped panel instead of a full-width sheet', async () => {
    render(<NotificationBell layout="nav" />);
    fireEvent.click(await screen.findByRole('button', { name: /notifications/i }));
    const panel = await screen.findByRole('dialog', { name: 'Notifications' });
    expect(panel.style.width).toBe('340px');
    expect(panel.style.maxHeight).toContain('420px');
  });

  it('shrinks to the viewport on phones', async () => {
    const original = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 320, configurable: true });
    try {
      render(<NotificationBell layout="nav" />);
      fireEvent.click(await screen.findByRole('button', { name: /notifications/i }));
      const panel = await screen.findByRole('dialog', { name: 'Notifications' });
      expect(panel.style.width).toBe('296px');
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: original, configurable: true });
    }
  });
});

describe('isLiveAuctionRoute', () => {
  it('matches the trading floor and nothing else', async () => {
    const { isLiveAuctionRoute } = await import('@/lib/notifications');
    expect(isLiveAuctionRoute('/auctions')).toBe(true);
    expect(isLiveAuctionRoute('/auctions/a-1')).toBe(true);
    expect(isLiveAuctionRoute('/marketplace')).toBe(true);
    expect(isLiveAuctionRoute('/marketplace/x')).toBe(true);
    expect(isLiveAuctionRoute('/collection')).toBe(false);
    expect(isLiveAuctionRoute('/')).toBe(false);
    expect(isLiveAuctionRoute(null)).toBe(false);
    expect(isLiveAuctionRoute(undefined)).toBe(false);
  });
});
