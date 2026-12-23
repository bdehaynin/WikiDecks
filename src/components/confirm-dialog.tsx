'use client';

/**
 * components/confirm-dialog.tsx
 * ---------------------------------------------------------------------------
 * A WikiDecks yes/no dialog, used instead of `window.confirm` so bulk and
 * destructive actions look like the rest of the game and work in every
 * browser shell.
 */

import type { ReactNode } from 'react';

import { ModalShell } from './modal-shell';

export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  danger = false,
  busy = false,
  above,
  onConfirm,
  onCancel,
}: {
  title: string;
  /** Leave out when the title says it all. */
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** Red confirm button for actions that delete something. */
  danger?: boolean;
  busy?: boolean;
  /** See `ModalShell`. */
  above?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ModalShell title={title} above={above} onClose={() => (busy ? undefined : onCancel())}>
      {children ? <div className="text-sm leading-6 text-ink-secondary">{children}</div> : null}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" disabled={busy} onClick={onCancel}>
          {cancelLabel}
        </button>
        <button
          type="button"
          className={danger ? 'btn-danger' : 'btn-primary'}
          disabled={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </ModalShell>
  );
}
