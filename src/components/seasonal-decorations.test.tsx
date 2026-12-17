// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SEASONAL_THEME_KEY } from '@/lib/settings';
import { SeasonalDecorations } from './seasonal-decorations';

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  // jsdom has no canvas; the snow layer must cope with a null context.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('SeasonalDecorations', () => {
  it('shows the holiday decorations in December, without catching clicks', async () => {
    vi.setSystemTime(new Date(2026, 11, 16, 12));
    await act(async () => {
      render(<SeasonalDecorations />);
    });
    const layer = screen.getByTestId('holiday-decorations');
    expect(layer.className).toContain('pointer-events-none');
    expect(layer.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows nothing outside the season', async () => {
    vi.setSystemTime(new Date(2026, 6, 1, 12));
    await act(async () => {
      render(<SeasonalDecorations />);
    });
    expect(screen.queryByTestId('holiday-decorations')).toBeNull();
  });

  it('shows nothing when turned off on this device', async () => {
    vi.setSystemTime(new Date(2026, 11, 16, 12));
    window.localStorage.setItem(SEASONAL_THEME_KEY, 'off');
    await act(async () => {
      render(<SeasonalDecorations />);
    });
    expect(screen.queryByTestId('holiday-decorations')).toBeNull();
  });
});

describe('SeasonalThemeSwitch', () => {
  it('turns the decorations off and on, saved on this device', async () => {
    vi.setSystemTime(new Date(2026, 11, 16, 12));
    const { SeasonalThemeSwitch } = await import('./settings-account-controls');
    await act(async () => {
      render(
        <>
          <SeasonalThemeSwitch />
          <SeasonalDecorations />
        </>,
      );
    });
    const toggle = screen.getByRole('switch', { name: 'Holiday theme' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await act(async () => toggle.click());
    expect(window.localStorage.getItem(SEASONAL_THEME_KEY)).toBe('off');
    expect(screen.queryByTestId('holiday-decorations')).toBeNull();
    await act(async () => toggle.click());
    expect(screen.getByTestId('holiday-decorations')).toBeTruthy();
  });

  it('is hidden outside the season', async () => {
    vi.setSystemTime(new Date(2026, 6, 1, 12));
    const { SeasonalThemeSwitch } = await import('./settings-account-controls');
    await act(async () => {
      render(<SeasonalThemeSwitch />);
    });
    expect(screen.queryByRole('switch')).toBeNull();
  });
});
