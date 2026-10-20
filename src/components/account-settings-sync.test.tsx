// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getUserSettings, setUserSettings } from '@/lib/api-client';
import { SOUND_KEY } from '@/lib/settings';
import { AccountSettingsSync } from './account-settings-sync';

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'user-1' } }, status: 'authenticated' }),
}));
vi.mock('@/lib/api-client', () => ({
  getUserSettings: vi.fn(),
  setUserSettings: vi.fn(),
}));
vi.mock('@/lib/web-push', () => ({ syncWebPushSubscription: vi.fn() }));

const mockGet = vi.mocked(getUserSettings);
const mockSet = vi.mocked(setUserSettings);

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
});

afterEach(() => cleanup());

describe('account audio preference sync', () => {
  it('uses the signed-in account value instead of the device mirror', async () => {
    window.localStorage.setItem(SOUND_KEY, 'off');
    mockGet.mockResolvedValue({
      settings: { blurArtwork: true, blockedWords: [], soundEnabled: true },
    });

    render(<AccountSettingsSync />);

    await waitFor(() => expect(window.localStorage.getItem(SOUND_KEY)).toBe('on'));
    expect(mockSet).not.toHaveBeenCalled();
  });

  it('adopts a legacy device preference when the account has no saved value yet', async () => {
    window.localStorage.setItem(SOUND_KEY, 'off');
    mockGet.mockResolvedValue({
      settings: { blurArtwork: true, blockedWords: [], soundEnabled: null },
    });
    mockSet.mockResolvedValue({
      settings: { blurArtwork: true, blockedWords: [], soundEnabled: false },
    });

    render(<AccountSettingsSync />);

    await waitFor(() => expect(mockSet).toHaveBeenCalledWith({ soundEnabled: false }));
    expect(window.localStorage.getItem(SOUND_KEY)).toBe('off');
  });
});
