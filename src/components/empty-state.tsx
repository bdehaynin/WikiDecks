/**
 * components/empty-state.tsx
 * ---------------------------------------------------------------------------
 * Shared empty panel: centered icon, heading, supporting copy and an
 * optional action. One look for every "nothing here" surface so empty
 * binders, boards and inboxes read as one product.
 */

'use client';

import type { ReactNode } from 'react';

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="panel flex flex-col items-center gap-3 px-6 py-16 text-center">
      {icon}
      <h2 className="text-lg font-semibold text-white">{title}</h2>
      {description ? <p className="max-w-md text-sm text-slate-400">{description}</p> : null}
      {action}
    </div>
  );
}
