'use client';

/**
 * components/theme-provider.tsx
 * ---------------------------------------------------------------------------
 * Class-based theme state, persisted in `localStorage`.
 *
 * WikiDecks ships a single dark-first theme: every surface token in
 * `tailwind.config.ts` is dark, and no `dark:` variants exist anywhere, so
 * the resolved theme is always dark. This provider still owns the toggle
 * plumbing (preference state, `dark` class on `<html>`, `color-scheme`)
 * so a future light theme only needs tokens — no component changes.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type ThemePreference = 'dark' | 'system';

const STORAGE_KEY = 'wikidex-theme';

interface ThemeContextValue {
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
  /** Always 'dark' today; derived so callers never branch on tokens. */
  resolved: 'dark';
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStored(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === 'system' ? 'system' : 'dark';
  } catch {
    return 'dark';
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>('dark');

  // Read the persisted choice after mount (never during SSR: localStorage
  // does not exist on the server and the first paint must match it).
  useEffect(() => {
    setPreferenceState(readStored());
  }, []);

  useEffect(() => {
    // Single dark theme: the class is always present. When a light theme
    // ships, this effect becomes the `preference === 'dark' || system-is-dark`
    // branch and nothing else changes.
    document.documentElement.classList.add('dark');
    document.documentElement.style.colorScheme = 'dark';
  }, [preference]);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Private mode etc: the in-memory choice still applies this session.
    }
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ preference, setPreference, resolved: 'dark' }),
    [preference, setPreference],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (context) return context;
  return { preference: 'dark', setPreference: () => undefined, resolved: 'dark' };
}
