// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SEASONAL_THEME_KEY } from '@/lib/seasons';
import { SeasonalDecorations, SeasonalGarland } from './seasonal-decorations';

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

  it.each([
    ['valentine', new Date(2027, 1, 12, 12), '.season-heart'],
    ['blossom', new Date(2027, 2, 28, 12), '.season-flower'],
  ])('dresses the page for %s, without the snow and its lights', async (id, date, ornament) => {
    vi.setSystemTime(date);
    let container!: HTMLElement;
    await act(async () => {
      container = render(<SeasonalDecorations />).container;
    });
    expect(screen.getByTestId(`${id}-decorations`).className).toContain('pointer-events-none');
    expect(container.querySelector(ornament)).not.toBeNull();
    expect(container.querySelector('.holiday-bulb, .holiday-snowbank')).toBeNull();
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

  it('takes the name of the season that runs', async () => {
    vi.setSystemTime(new Date(2027, 2, 28, 12));
    const { SeasonalThemeSwitch } = await import('./settings-account-controls');
    await act(async () => {
      render(<SeasonalThemeSwitch />);
    });
    expect(screen.getByRole('switch', { name: 'Cherry blossom theme' })).toBeTruthy();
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

describe('SeasonalGarland', () => {
  it('drapes lights on the chrome in season and not when turned off', async () => {
    vi.setSystemTime(new Date(2026, 11, 16, 12));
    const { container, unmount } = render(<SeasonalGarland className="inset-x-0 top-0" />);
    await act(async () => {});
    expect(container.querySelector('[aria-hidden]')?.className).toContain('pointer-events-none');
    expect(container.querySelector('.holiday-bulb')).not.toBeNull();
    unmount();

    window.localStorage.setItem(SEASONAL_THEME_KEY, 'off');
    const off = render(<SeasonalGarland className="inset-x-0 top-0" />);
    await act(async () => {});
    expect(off.container.innerHTML).toBe('');
  });

  it('marks the page while the season shows, so the footer can clear the snowbank', async () => {
    vi.setSystemTime(new Date(2026, 11, 16, 12));
    const { unmount } = render(<SeasonalDecorations layout="shell" />);
    await act(async () => {});
    expect(document.documentElement.dataset.season).toBe('holidays');
    unmount();
    expect(document.documentElement.dataset.season).toBeUndefined();
  });
});
