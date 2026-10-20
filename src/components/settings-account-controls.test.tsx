// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContentPreferences, UsernameEditor } from './settings-account-controls';
import { ARTWORK_BLUR_KEY, BLOCKED_WORDS_KEY } from '@/lib/settings';
import { setUserSettings, updateUsername } from '@/lib/api-client';

const notify = vi.hoisted(() => vi.fn());
vi.mock('@/components/toast-provider', () => ({ useToast: () => ({ notify }) }));
vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<object>()),
  setUserSettings: vi.fn(),
  updateUsername: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('settings controls', () => {
  it('disables renaming during the persisted cooldown', () => {
    render(
      <UsernameEditor current="Ada" changedAt={new Date().toISOString()} onRenamed={vi.fn()} />,
    );
    expect(screen.getByLabelText('Username').hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(/change your username again/)).toBeTruthy();
  });
  it('checks availability and saves only an available username', async () => {
    const renamed = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ state: 'available' }))),
    );
    vi.mocked(updateUsername).mockResolvedValue({ username: 'Grace' });
    render(<UsernameEditor current="Ada" onRenamed={renamed} />);
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'Grace' } });
    await screen.findByText('Username available.');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateUsername).toHaveBeenCalledWith('Grace'));
    expect(renamed).toHaveBeenCalledOnce();
  });
  it('adds normalized words and rolls back a failed account write', async () => {
    localStorage.setItem(BLOCKED_WORDS_KEY, JSON.stringify(['existing']));
    vi.mocked(setUserSettings).mockResolvedValue({
      settings: { blurArtwork: true, blockedWords: ['existing', 'cafe'], soundEnabled: true },
    });
    render(<ContentPreferences />);
    fireEvent.change(screen.getByLabelText('Add a blocked word'), {
      target: { value: 'Café, CAFÉ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(setUserSettings).toHaveBeenCalledWith({ blockedWords: ['existing', 'cafe'] }),
    );
    expect(await screen.findByText('cafe')).toBeTruthy();
    vi.mocked(setUserSettings).mockRejectedValue(new Error('Session expired.'));
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Blur sensitive card artwork' }));
    });
    expect(localStorage.getItem(ARTWORK_BLUR_KEY)).toBe('on');
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Session expired.');
  });
});
