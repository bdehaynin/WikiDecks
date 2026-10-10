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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NotificationBell } from './notification-bell';

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'u-me', username: 'Me' } }, status: 'authenticated' }),
}));

vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));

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
