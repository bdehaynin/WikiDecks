// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NOTIFY_DECLINED_KEY } from '@/lib/pwa';
import { NotificationPrompt } from './notification-prompt';

const mocks = vi.hoisted(() => ({
  status: 'authenticated',
  standalone: true,
  os: 'android' as 'android' | 'ios' | null,
  supported: true,
  permission: 'default',
  state: 'disabled',
  enableWebPush: vi.fn(),
}));

vi.mock('next-auth/react', () => ({ useSession: () => ({ status: mocks.status }) }));
vi.mock('@/lib/platform', () => ({
  isCapacitorNative: () => false,
  isStandaloneDisplay: () => mocks.standalone,
  getMobileOs: () => mocks.os,
}));
vi.mock('@/lib/web-push', () => ({
  supportsWebPush: () => mocks.supported,
  getWebPushState: () => Promise.resolve(mocks.state),
  enableWebPush: mocks.enableWebPush,
}));

async function showSheet() {
  render(<NotificationPrompt />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1600);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  Object.assign(mocks, {
    status: 'authenticated',
    standalone: true,
    os: 'android',
    supported: true,
    permission: 'default',
    state: 'disabled',
  });
  mocks.enableWebPush.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('Notification', {
    get permission() {
      return mocks.permission;
    },
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('NotificationPrompt', () => {
  it('offers notifications to a signed-in player in the installed mobile app', async () => {
    await showSheet();
    expect(screen.getByRole('dialog', { name: /turn on notifications/i })).toBeTruthy();
  });

  it.each([
    ['not installed', { standalone: false }],
    ['signed out', { status: 'unauthenticated' }],
    ['desktop', { os: null }],
    ['unsupported browser', { supported: false }],
    ['permission already decided', { permission: 'granted' }],
    ['already subscribed', { state: 'enabled' }],
    ['not configured', { state: 'unconfigured' }],
  ])('stays hidden when %s', async (_name, patch) => {
    Object.assign(mocks, patch);
    await showSheet();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays hidden once declined, and No thanks declines for good', async () => {
    window.localStorage.setItem(NOTIFY_DECLINED_KEY, '1');
    await showSheet();
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();
    window.localStorage.clear();
    await showSheet();
    fireEvent.click(screen.getByRole('button', { name: /no thanks/i }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.localStorage.getItem(NOTIFY_DECLINED_KEY)).toBe('1');
    cleanup();
    await showSheet();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('enables web push from the button and closes', async () => {
    await showSheet();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /turn on notifications/i }));
    });
    expect(mocks.enableWebPush).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the error and stays open when permission is refused', async () => {
    mocks.enableWebPush.mockRejectedValue(new Error('Notifications are blocked.'));
    await showSheet();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /turn on notifications/i }));
    });
    expect(screen.getByRole('alert').textContent).toContain('blocked');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
