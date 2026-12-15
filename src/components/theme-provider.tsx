'use client';

/**
 * components/theme-provider.tsx
 * ---------------------------------------------------------------------------
 * Class-based theme state, persisted in `localStorage`.
 *
 * Two explicit choices - Light first, Dark second - and no System option:
 * an explicit toggle beats a brightness guess. The `dark` class on `<html>`
 * drives the dark look; without it the light chrome layer in `globals.css`
 * (`html:not(.dark)` overrides) takes over. Card artwork is untouched in
 * both modes.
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
import { Moon, Sun } from 'lucide-react';

import { cn } from '@/lib/cn';

export type ThemePreference = 'light' | 'dark';

const STORAGE_KEY = 'wikidex-theme';

interface ThemeContextValue {
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
  /** The applied theme (== preference; no OS guessing). */
  resolved: ThemePreference;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/**
 * Parse a stored preference. Anything outside Light/Dark - including the
 * retired `system` value - falls back to Dark, so legacy devices keep the
 * look they always had.
 */
export function parseThemePreference(raw: string | null | undefined): ThemePreference {
  if (raw === 'light' || raw === 'dark') return raw;
  return 'dark';
}

function readStored(): ThemePreference {
  try {
    return parseThemePreference(window.localStorage.getItem(STORAGE_KEY));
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
    const sync = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) setPreferenceState(readStored());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  useEffect(() => {
    // The single class switch the whole theme hangs on: present for Dark,
    // absent for Light (whose chrome lives in `globals.css`).
    document.documentElement.classList.toggle('dark', preference === 'dark');
    document.documentElement.style.colorScheme = preference;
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
    () => ({ preference, setPreference, resolved: preference }),
    [preference, setPreference],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (context) return context;
  return { preference: 'dark', setPreference: () => undefined, resolved: 'dark' };
}

/**
 * One square button, same size as the notification bell: shows the theme
 * currently applied (sun in light, moon in dark) and flips it on tap.
 */
export function ThemeIconButton({ className }: { className?: string }) {
  const { resolved, setPreference } = useTheme();
  const next: ThemePreference = resolved === 'dark' ? 'light' : 'dark';
  const Icon = resolved === 'dark' ? Moon : Sun;
  return (
    <button
      type="button"
      onClick={() => setPreference(next)}
      aria-label={`Switch to ${next} theme`}
      title={`${resolved === 'dark' ? 'Dark' : 'Light'} theme (tap for ${next})`}
      className={cn(
        'inline-flex h-8 w-8 flex-none items-center justify-center rounded-lg border border-[var(--border2)] bg-[var(--surface)] text-[var(--text2)] shadow-[var(--shadow-btn)] transition-colors hover:text-[var(--ink)]',
        className,
      )}
    >
      <Icon className="h-4 w-4" aria-hidden />
    </button>
  );
}

/**
 * Light-first theme radio group for `/settings`. Order is the contract:
 * Light, then Dark - no System option.
 */
export function ThemeSelector() {
  const { preference, setPreference } = useTheme();
  return (
    <div className="flex gap-2" role="radiogroup" aria-label="Theme">
      <ThemeOption
        value="light"
        current={preference}
        onPick={setPreference}
        icon={<Sun className="h-4 w-4" aria-hidden />}
        label="Light"
        hint="Light theme"
      />
      <ThemeOption
        value="dark"
        current={preference}
        onPick={setPreference}
        icon={<Moon className="h-4 w-4" aria-hidden />}
        label="Dark"
        hint="Dark theme"
      />
    </div>
  );
}

function ThemeOption({
  value,
  current,
  onPick,
  icon,
  label,
  hint,
}: {
  value: ThemePreference;
  current: ThemePreference;
  onPick: (value: ThemePreference) => void;
  icon: React.ReactNode;
  label: string;
  hint: string;
}) {
  const active = current === value;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={() => onPick(value)}
      className={cn(
        'flex flex-1 items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors',
        active
          ? 'border-blue-400 bg-blue-500/10'
          : 'border-surface-border bg-surface-sunken hover:border-slate-500',
      )}
    >
      <span className={cn(active ? 'text-blue-700 dark:text-blue-300' : 'text-slate-500')}>
        {icon}
      </span>
      <span>
        <span className="block text-sm font-medium text-ink">{label}</span>
        <span className="block text-[11px] text-slate-500">{hint}</span>
      </span>
    </button>
  );
}
