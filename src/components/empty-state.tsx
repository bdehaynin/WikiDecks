/**
 * components/empty-state.tsx
 * ---------------------------------------------------------------------------
 * Shared empty panel: centered icon, heading, supporting copy and an
 * optional action. One look for every "nothing here" surface so empty
 * binders, boards and inboxes read as one product.
 */

'use client';

import type { ReactNode } from 'react';

import { cn } from '@/lib/cn';

export function EmptyState({
  icon,
  title,
  description,
  action,
  bare = false,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  /** Inside a panel already: no second box. */
  bare?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-3 px-6 text-center',
        bare ? 'py-10' : 'panel py-16',
      )}
    >
      {/* A soft disc behind the icon: an empty page should still look looked after. */}
      {icon ? (
        <span className="grid h-16 w-16 place-items-center rounded-full bg-surface-sunken ring-1 ring-inset ring-surface-border">
          {icon}
        </span>
      ) : null}
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      {description ? <p className="max-w-md text-sm text-ink-muted">{description}</p> : null}
      {action}
    </div>
  );
}
