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
import { NotificationsView } from './notifications-view';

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
import { AUCTION_ENTERED_EVENT, NOTICES_DUE_EVENT } from '@/lib/notifications';
import { noteServerDate } from '@/lib/server-clock';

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
        detail: 'Pick your deck to accept.',
        href: '/battle',
        createdAt: now,
      },
      {
        id: 'guild:2',
        kind: 'guild_invite',
        title: 'Guild invitation from Keepers',
        detail: 'Open your invitations.',
        href: '/battle',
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
  it('makes the page read its data again only for a sale that came after it loaded', async () => {
    const refreshed = vi.fn();
    window.addEventListener('wikidecks:player-auction-sale', refreshed);
    const sale = (id: string) => ({
      id,
      kind: 'sale' as const,
      title: 'Card sold',
      detail: 'Mars sold for 40 coins.',
      href: '/auctions',
      createdAt: now,
    });
    mockedFeed.mockResolvedValue({ notifications: [sale('sale:1')] });
    render(<NotificationBell layout="nav" />);
    await screen.findByRole('button', { name: /notifications, 1 unread/i });
    expect(refreshed).not.toHaveBeenCalled();

    mockedFeed.mockResolvedValue({ notifications: [sale('sale:1'), sale('sale:2')] });
    fireEvent(window, new Event(NOTICES_DUE_EVENT));
    await screen.findByRole('button', { name: /notifications, 2 unread/i });
    expect(refreshed).toHaveBeenCalledTimes(1);
    window.removeEventListener('wikidecks:player-auction-sale', refreshed);
  });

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
    expect(await screen.findByText('Guild invitation from Keepers')).toBeTruthy();
  });

  it("puts the same number on the installed app's icon, and clears it once all is read", async () => {
    const device = { setAppBadge: vi.fn(async () => {}), clearAppBadge: vi.fn(async () => {}) };
    Object.assign(navigator, device);
    render(<NotificationBell layout="nav" />);
    await vi.waitFor(() => expect(device.setAppBadge).toHaveBeenCalledWith(2));
    expect(device.clearAppBadge).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Notifications/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark all read' }));
    await vi.waitFor(() => expect(device.clearAppBadge).toHaveBeenCalled());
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

  it('keeps notices unread until each is opened, and links to the full list', async () => {
    render(<NotificationBell layout="nav" />);
    fireEvent.click(await screen.findByRole('button', { name: /notifications, 2 unread/i }));
    // Opening the panel only shows the notices.
    expect(screen.getByRole('button', { name: /notifications, 2 unread/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See all' }).getAttribute('href')).toBe(
      '/notifications',
    );
    fireEvent.click(screen.getByText('Duel challenge from Rival'));
    expect(await screen.findByRole('button', { name: /notifications, 1 unread/i })).toBeTruthy();
  });

  it('clears every notice with Mark all read', async () => {
    render(<NotificationBell layout="nav" />);
    fireEvent.click(await screen.findByRole('button', { name: /notifications, 2 unread/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeTruthy();
  });

  it('clears the newest notices on a device whose clock runs slow', async () => {
    const real = Date.now();
    noteServerDate(new Date(real + 60 * 60_000).toUTCString());
    mockedFeed.mockResolvedValue({
      notifications: [
        {
          id: 'n-new',
          kind: 'friend_request',
          title: 'Friend request from Rival',
          detail: '',
          href: '/friends',
          createdAt: new Date(real + 59 * 60_000).toISOString(),
        },
      ],
    });
    try {
      render(<NotificationBell layout="nav" />);
      fireEvent.click(await screen.findByRole('button', { name: /notifications, 1 unread/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
      expect(await screen.findByRole('button', { name: 'Notifications' })).toBeTruthy();
    } finally {
      noteServerDate(new Date().toUTCString());
    }
  });

  it('tells a win, a loss and a draw apart', async () => {
    const over = (id: string, outcome: 'won' | 'lost' | 'draw') => ({
      id,
      kind: 'battle_over' as const,
      title: `Battle ${id}`,
      detail: '',
      href: '/battle',
      createdAt: now,
      outcome,
    });
    mockedFeed.mockResolvedValue({
      notifications: [over('a', 'won'), over('b', 'lost'), over('c', 'draw')],
    });
    render(<NotificationBell layout="nav" />);
    fireEvent.click(await screen.findByRole('button', { name: /notifications, 3 unread/i }));
    expect(screen.getByText('Victory')).toBeTruthy();
    expect(screen.getByText('Defeat')).toBeTruthy();
    expect(screen.getByText('Draw')).toBeTruthy();
  });
});

describe('NotificationBell polling cadence', () => {
  it('polls every 15s on the trading floor, and at once when a lot on screen has news', async () => {
    vi.useFakeTimers();
    currentPath = '/auctions';
    render(<NotificationBell layout="nav" />);
    await act(async () => {});
    expect(screen.getByRole('button', { name: /notifications/i })).toBeTruthy();
    expect(mockedFeed).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(mockedFeed).toHaveBeenCalledTimes(2);
    await act(async () => {
      window.dispatchEvent(new Event(NOTICES_DUE_EVENT));
    });
    expect(mockedFeed).toHaveBeenCalledTimes(3);
  });

  it('stays slow there for a player with no lot and no bid, until they bid', async () => {
    vi.useFakeTimers();
    currentPath = '/auctions';
    mockedFeed.mockResolvedValue({ notifications: [], atStake: false });
    render(<NotificationBell layout="nav" />);
    await act(async () => {});
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(mockedFeed).toHaveBeenCalledTimes(1);
    mockedFeed.mockResolvedValue({ notifications: [], atStake: true });
    await act(async () => {
      window.dispatchEvent(new Event(AUCTION_ENTERED_EVENT));
    });
    expect(mockedFeed).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(mockedFeed).toHaveBeenCalledTimes(3);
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
    // The feed was just read: changing page only moves the next read.
    await act(async () => {
      vi.advanceTimersByTime(44_000);
    });
    expect(mockedFeed).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(1_000);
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
      vi.advanceTimersByTime(15_000);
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

describe('NotificationBell panel anchoring', () => {
  const rect = (left: number, top: number, width = 32, height = 32) => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  });

  function stubViewport(width: number, height: number) {
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: height, configurable: true });
  }

  function stubButtonBox(box: ReturnType<typeof rect>) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(box);
  }

  afterEach(() => {
    vi.restoreAllMocks();
    stubViewport(1024, 768);
  });

  it("hangs from the bell's left edge and grows to the right", async () => {
    stubViewport(1280, 800);
    stubButtonBox(rect(232, 20));
    render(<NotificationBell />);
    fireEvent.click(await screen.findByRole('button', { name: /notifications/i }));
    const panel = await screen.findByRole('dialog', { name: 'Notifications' });
    expect(panel.style.left).toBe('232px');
    expect(panel.style.top).toBe('62px');
    expect(panel.style.width).toBe('340px');
  });

  it('shifts left only when growing right would leave the viewport', async () => {
    stubViewport(1000, 800);
    stubButtonBox(rect(900, 20));
    render(<NotificationBell />);
    fireEvent.click(await screen.findByRole('button', { name: /notifications/i }));
    const panel = await screen.findByRole('dialog', { name: 'Notifications' });
    expect(panel.style.left).toBe('648px');
  });

  it('becomes an edge-to-edge card with symmetric margins on phones', async () => {
    stubViewport(360, 720);
    stubButtonBox(rect(96, 12));
    render(<NotificationBell />);
    fireEvent.click(await screen.findByRole('button', { name: /notifications/i }));
    const panel = await screen.findByRole('dialog', { name: 'Notifications' });
    expect(panel.style.width).toBe('336px');
    expect(panel.style.left).toBe('12px');
  });

  it('flips above the bell when a short window has no room underneath', async () => {
    stubViewport(900, 380);
    stubButtonBox(rect(120, 300));
    render(<NotificationBell />);
    fireEvent.click(await screen.findByRole('button', { name: /notifications/i }));
    const panel = await screen.findByRole('dialog', { name: 'Notifications' });
    expect(panel.style.top).toBe('12px');
    expect(panel.style.maxHeight).toBe('278px');
  });

  it('closes on Escape and returns focus to the bell', async () => {
    render(<NotificationBell />);
    const trigger = await screen.findByRole('button', { name: /notifications/i });
    fireEvent.click(trigger);
    await screen.findByRole('dialog', { name: 'Notifications' });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('shows new notices on an open Notifications page, not only on the badge', async () => {
    render(
      <>
        <NotificationBell />
        <NotificationsView />
      </>,
    );
    await screen.findByText('Duel challenge from Rival');
    const { notifications } = await mockedFeed.mock.results[0]!.value;
    const later = { ...notifications[0], id: 'duel:2', title: 'Duel challenge from Newcomer' };
    mockedFeed.mockResolvedValue({ notifications: [later, ...notifications] });
    const reads = mockedFeed.mock.calls.length;
    await act(async () => void window.dispatchEvent(new Event(NOTICES_DUE_EVENT)));
    await screen.findByText('Duel challenge from Newcomer');
    expect(mockedFeed.mock.calls.length).toBe(reads + 1);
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
