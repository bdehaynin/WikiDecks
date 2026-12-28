'use client';

import { useEffect, type ReactNode } from 'react';

import type { LeaderboardScope } from '@/lib/leaderboard-hints';

import { LoadError } from './load-error';
import { PanelLoading } from './page-loading';
import { useRewards } from './rewards-shell';
import type { Loadable } from './use-board';
import { useKeptPlace } from './use-kept-place';

/** A board once it has loaded, its error with a way to try again, or a spinner. */
export function Loaded<T>({
  state,
  children,
}: {
  state: Loadable<T> | null;
  children: (data: T) => ReactNode;
}) {
  if (state?.status === 'ok') return <>{children(state.data)}</>;
  if (state?.status === 'error') {
    return <LoadError message={state.error} onRetry={state.retry} />;
  }
  return <PanelLoading />;
}

const SCOPES: Array<[LeaderboardScope, string]> = [
  ['everyone', 'Everyone'],
  ['friends', 'Friends'],
];

/** Everyone, or the player and their friends. Kept across tabs and on return with Back. */
export function ScopeSwitch() {
  const { scope, setScope } = useRewards();
  const { kept, keep } = useKeptPlace<LeaderboardScope>('boards');
  useEffect(() => {
    if (kept) setScope(kept);
  }, [kept, setScope]);
  useEffect(() => keep(scope), [keep, scope]);
  return (
    <div
      role="group"
      aria-label="Show players"
      className="inline-flex rounded-lg bg-surface-sunken p-1 ring-1 ring-inset ring-surface-border"
    >
      {SCOPES.map(([value, text]) => (
        <button
          key={value}
          type="button"
          aria-pressed={scope === value}
          onClick={() => setScope(value)}
          className={
            scope === value
              ? 'rounded-md bg-surface px-3 py-1.5 text-xs font-semibold text-ink shadow-sm max-xl:py-2.5'
              : 'rounded-md px-3 py-1.5 text-xs font-medium text-ink-muted hover:text-ink max-xl:py-2.5'
          }
        >
          {text}
        </button>
      ))}
    </div>
  );
}
