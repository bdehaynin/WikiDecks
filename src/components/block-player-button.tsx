'use client';

/**
 * components/block-player-button.tsx
 * ---------------------------------------------------------------------------
 * Block or unblock a player. Blocking asks first, because it also ends the
 * friendship; unblocking is immediate. The question also offers a report, for
 * someone who came to stop a player and may not have seen the Report button.
 */

import { useState } from 'react';
import { Ban, Loader2 } from 'lucide-react';

import { errorMessage, setPlayerBlocked } from '@/lib/api-client';
import { ConfirmDialog } from './confirm-dialog';
import { ReportDialog } from './report-dialog';
import { useToast } from './toast-provider';

export function BlockPlayerButton({
  userId,
  username,
  blocked,
  onChange,
  context = 'profile',
  className = 'btn-ghost !px-3 !py-1.5 text-sm',
}: {
  userId: string;
  username: string;
  blocked: boolean;
  onChange: (blocked: boolean) => void;
  /** What a report from here is about: the profile, or the messages in this conversation. */
  context?: 'profile' | 'message';
  className?: string;
}) {
  const { notify } = useToast();
  const [asking, setAsking] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save(next: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      await setPlayerBlocked(userId, next);
      setAsking(false);
      notify(next ? `${username} is blocked.` : `${username} is no longer blocked.`, 'success');
      onChange(next);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not save that. Try again.'), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => (blocked ? void save(false) : setAsking(true))}
        aria-label={`${blocked ? 'Unblock' : 'Block'} ${username}`}
        className={className}
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        ) : (
          <Ban className="h-4 w-4" aria-hidden />
        )}
        <span>{blocked ? 'Unblock' : 'Block'}</span>
      </button>
      {asking ? (
        <ConfirmDialog
          title={`Block ${username}?`}
          confirmLabel="Block"
          danger
          busy={busy}
          onConfirm={() => void save(true)}
          onCancel={() => setAsking(false)}
        >
          You won’t get messages, challenges or friend requests from each other. This ends your
          friendship and any trade offers between you.{' '}
          <button
            type="button"
            className="font-semibold text-ink-accent hover:underline"
            onClick={() => {
              setAsking(false);
              setReporting(true);
            }}
          >
            Report this player
          </button>
        </ConfirmDialog>
      ) : null}
      {reporting ? (
        <ReportDialog
          title={`Report ${username}`}
          target={{ context, userId }}
          onClose={() => setReporting(false)}
        />
      ) : null}
    </>
  );
}
