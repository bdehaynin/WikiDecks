'use client';

/**
 * components/block-player-button.tsx
 * ---------------------------------------------------------------------------
 * Block or unblock a player. Blocking asks first, because it also ends the
 * friendship; unblocking is immediate.
 */

import { useState } from 'react';
import { Ban, Loader2 } from 'lucide-react';

import { errorMessage, setPlayerBlocked } from '@/lib/api-client';
import { SELLER } from '@/lib/legal';
import { ConfirmDialog } from './confirm-dialog';
import { useToast } from './toast-provider';

/** A report is an email to the publisher that already says who it is about. */
function reportHref(userId: string, username: string): string {
  const profile = `${window.location.origin}/profile?userId=${encodeURIComponent(userId)}`;
  const subject = encodeURIComponent(`Report a player: ${username}`);
  const body = encodeURIComponent(`Player: ${username}\nProfile: ${profile}\n\nWhat happened:\n`);
  return `mailto:${SELLER.contactEmail}?subject=${subject}&body=${body}`;
}

export function BlockPlayerButton({
  userId,
  username,
  blocked,
  onChange,
  report = false,
  className = 'btn-ghost !px-3 !py-1.5 text-sm',
}: {
  userId: string;
  username: string;
  blocked: boolean;
  onChange: (blocked: boolean) => void;
  /** Offer a report beside Unblock, on a profile. */
  report?: boolean;
  className?: string;
}) {
  const { notify } = useToast();
  const [asking, setAsking] = useState(false);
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
        {blocked ? 'Unblock' : 'Block'}
      </button>
      {blocked && report ? (
        <a className="btn-ghost !px-3 !py-1.5 text-sm" href={reportHref(userId, username)}>
          Report
        </a>
      ) : null}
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
          <a
            className="font-semibold text-ink-accent hover:underline"
            href={reportHref(userId, username)}
          >
            Report this player
          </a>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
