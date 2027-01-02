// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BATTLE_FINISHED_EVENT, NOTIFY_DECLINED_KEY, PACK_FINISHED_EVENT } from '@/lib/pwa';
import { NotificationPrompt } from './notification-prompt';

const mocks = vi.hoisted(() => ({
  status: 'authenticated',
  standalone: true,
  os: 'android' as 'android' | 'ios' | null,
  supported: true,
  permission: 'default',
  state: 'disabled',
  enableWebPush: vi.fn(),
  settings: { emailStreak: false, emailFreePack: false } as Record<string, boolean>,
  setUserSettings: vi.fn(),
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

vi.mock('@/lib/api-client', () => ({
  getUserSettings: () => Promise.resolve({ settings: mocks.settings }),
  setUserSettings: mocks.setUserSettings,
}));

async function finishPack(path = '/pack') {
  window.history.replaceState(null, '', path);
  render(<NotificationPrompt />);
  await act(async () => {
    window.dispatchEvent(new Event(PACK_FINISHED_EVENT));
    await vi.advanceTimersByTimeAsync(1300);
  });
}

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
    settings: { emailStreak: false, emailFreePack: false },
  });
  mocks.setUserSettings.mockReset().mockResolvedValue({ settings: {} });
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
  it('waits for the Packs page instead of opening over a battle', async () => {
    await finishPack('/battle/b1');
    expect(screen.queryByRole('dialog')).toBeNull();
    window.history.replaceState(null, '', '/pack');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(screen.getByRole('dialog', { name: 'Turn on notifications' })).toBeDefined();
  });

  it('offers reminders after a finished battle, once the player leaves it', async () => {
    Object.assign(mocks, { standalone: false, os: null });
    window.history.replaceState(null, '', '/battle/b1');
    render(<NotificationPrompt />);
    await act(async () => {
      window.dispatchEvent(new Event(BATTLE_FINISHED_EVENT));
      await vi.advanceTimersByTimeAsync(1300);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    window.history.replaceState(null, '', '/collection');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(screen.getByRole('checkbox', { name: /email me reminders/i })).toBeTruthy();
  });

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
  it('waits until the player has finished writing', async () => {
    const box = document.body.appendChild(document.createElement('textarea'));
    box.focus();
    await finishPack();
    expect(screen.queryByRole('dialog')).toBeNull();
    box.remove();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(screen.getByRole('dialog')).toBeDefined();
  });
  describe('after a pack', () => {
    it('offers push and opt-in reminder emails on desktop, outside the installed app', async () => {
      Object.assign(mocks, { standalone: false, os: null });
      await finishPack();
      expect(screen.getByRole('dialog', { name: /turn on notifications/i })).toBeTruthy();
      const checkbox = screen.getByRole('checkbox', { name: /email me reminders/i });
      expect((checkbox as HTMLInputElement).checked).toBe(false);
    });

    it('does not appear on page load, only once a pack is finished', async () => {
      Object.assign(mocks, { standalone: false, os: null });
      await showSheet();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('turns on reminder emails only when the box is ticked', async () => {
      Object.assign(mocks, { standalone: false, os: null });
      await finishPack();
      fireEvent.click(screen.getByRole('checkbox', { name: /email me reminders/i }));
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /turn on notifications/i }));
      });
      expect(mocks.enableWebPush).toHaveBeenCalledOnce();
      expect(mocks.setUserSettings).toHaveBeenCalledWith({
        emailStreak: true,
        emailFreePack: true,
      });
      expect(window.localStorage.getItem(NOTIFY_DECLINED_KEY)).toBe('1');
    });

    it('leaves emails off when the box is not ticked', async () => {
      Object.assign(mocks, { standalone: false, os: null });
      await finishPack();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /turn on notifications/i }));
      });
      expect(mocks.setUserSettings).not.toHaveBeenCalled();
    });

    it('offers only the emails where push is unavailable', async () => {
      Object.assign(mocks, { standalone: false, supported: false });
      await finishPack();
      expect(screen.getByRole('dialog', { name: /email reminders/i })).toBeTruthy();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /email me reminders/i }));
      });
      expect(mocks.enableWebPush).not.toHaveBeenCalled();
      expect(mocks.setUserSettings).toHaveBeenCalledWith({
        emailStreak: true,
        emailFreePack: true,
      });
    });

    it('stays hidden when there is nothing left to offer, or after No thanks', async () => {
      Object.assign(mocks, {
        permission: 'granted',
        settings: { emailStreak: true, emailFreePack: false },
      });
      await finishPack();
      expect(screen.queryByRole('dialog')).toBeNull();
      cleanup();
      Object.assign(mocks, { permission: 'default' });
      window.localStorage.setItem(NOTIFY_DECLINED_KEY, '1');
      await finishPack();
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });
});
