// @vitest-environment jsdom
/**
 * components/theme-provider.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the Light-first theme selector.
 *
 * Order is the contract (Light, then Dark - no System), and the choice
 * persists to `localStorage` for the next visit. Legacy `system` values
 * degrade to Dark, the look those devices always had.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  parseThemePreference,
  ThemeProvider,
  ThemeSelector,
  ThemeIconButton,
} from './theme-provider';

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.classList.add('dark');
});

afterEach(() => {
  cleanup();
});

describe('parseThemePreference', () => {
  it('accepts the two explicit choices', () => {
    expect(parseThemePreference('light')).toBe('light');
    expect(parseThemePreference('dark')).toBe('dark');
  });

  it('retires System (and garbage) to Dark', () => {
    expect(parseThemePreference('system')).toBe('dark');
    expect(parseThemePreference(null)).toBe('dark');
    expect(parseThemePreference('midnight')).toBe('dark');
  });
});

describe('ThemeSelector', () => {
  function renderSelector() {
    render(
      <ThemeProvider>
        <ThemeSelector />
      </ThemeProvider>,
    );
  }

  it('lists Light before Dark, with no System option', () => {
    renderSelector();
    const options = screen.getAllByRole('radio');
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringContaining('Light'),
      expect.stringContaining('Dark'),
    ]);
    expect(screen.queryByRole('radio', { name: /system/i })).toBeNull();
  });

  it('toggles the document theme and persists the choice', () => {
    renderSelector();
    fireEvent.click(screen.getByRole('radio', { name: /light/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(window.localStorage.getItem('wikidex-theme')).toBe('light');

    fireEvent.click(screen.getByRole('radio', { name: /dark/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('wikidex-theme')).toBe('dark');
  });

  it('marks the active choice', () => {
    renderSelector();
    expect(screen.getByRole('radio', { name: /dark/i }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: /light/i }));
    expect(screen.getByRole('radio', { name: /light/i }).getAttribute('aria-checked')).toBe('true');
  });
});

describe('ThemeIconButton', () => {
  it('shows the applied theme (moon in dark, sun in light) and flips it on tap', () => {
    render(
      <ThemeProvider>
        <ThemeIconButton />
      </ThemeProvider>,
    );
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(window.localStorage.getItem('wikidex-theme')).toBe('light');
    expect(screen.getByRole('button', { name: 'Switch to dark theme' }).title).toMatch(
      /light theme/i,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('wikidex-theme')).toBe('dark');
  });
});
