import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { activeSeason, SEASONAL_THEME_KEY } from './seasons';
import { THEME_SCRIPT, THEME_STORAGE_KEY } from './theme-script';

// @vitest-environment jsdom

const run = (day: string) => {
  vi.setSystemTime(new Date(`${day}T12:00:00`));
  new Function(THEME_SCRIPT)();
  return document.documentElement;
};

describe('THEME_SCRIPT', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    document.documentElement.removeAttribute('data-season');
  });

  it.each(['2026-11-30', '2026-12-01', '2026-12-31', '2027-01-06', '2027-01-07'])(
    'marks the same season as the decorations on %s',
    (day) => {
      expect(run(day).dataset.season).toBe(activeSeason(new Date(`${day}T12:00:00`))?.id);
    },
  );

  it('leaves the season out when the player turned it off', () => {
    localStorage.setItem(SEASONAL_THEME_KEY, 'off');
    expect(run('2026-12-25').dataset.season).toBeUndefined();
  });

  it('is dark unless light was chosen', () => {
    expect(run('2026-12-25').classList.contains('dark')).toBe(true);
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    expect(run('2026-12-25').classList.contains('dark')).toBe(false);
  });
});
