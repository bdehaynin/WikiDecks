'use client';

/**
 * components/report-dialog.tsx
 * ---------------------------------------------------------------------------
 * Report a player, a message or a guild to the moderators: a reason, a few
 * words if they help, Send. The text that is reported goes along by itself.
 */

import { useId, useState } from 'react';
import { Flag, Loader2 } from 'lucide-react';

import { errorMessage, sendReport } from '@/lib/api-client';
import {
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  type ReportReason,
  type ReportTarget,
} from '@/lib/moderation';
import { ModalShell } from './modal-shell';
import { useToast } from './toast-provider';

/** What goes along with the report, said before it is sent. */
const SENT_ALONG: Record<ReportTarget['context'], string> = {
  profile: 'We receive a copy of their profile and of the trade notes they sent you.',
  message: 'We receive a copy of their profile and of their last 10 messages to you.',
  guild_message: 'We receive a copy of this message.',
  guild: 'We receive a copy of the guild’s name and description.',
};

export function ReportDialog({
  title,
  target,
  quote,
  onClose,
}: {
  title: string;
  target: ReportTarget;
  /** The message that is reported, to be sure it is the right one. */
  quote?: string;
  onClose: () => void;
}) {
  const id = useId();
  const { notify } = useToast();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteMissing = reason === 'other' && !note.trim();

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !reason || noteMissing) return;
    setBusy(true);
    setError(null);
    try {
      await sendReport({ target, reason, note: note.trim() || null });
      notify('Report sent. Thank you, we will look at it.', 'success');
      onClose();
    } catch (cause) {
      setError(errorMessage(cause, 'Could not send the report. Try again.'));
      setBusy(false);
    }
  }

  return (
    <ModalShell title={title} onClose={() => (busy ? undefined : onClose())}>
      <form onSubmit={send} className="space-y-4">
        {quote ? (
          <blockquote className="line-clamp-3 whitespace-pre-wrap break-words border-l-2 border-surface-border pl-3 text-sm text-ink-secondary">
            {quote}
          </blockquote>
        ) : null}
        <fieldset disabled={busy}>
          <legend className="mb-1 text-sm font-medium text-ink">What is wrong?</legend>
          {REPORT_REASONS.map((choice) => (
            <label
              key={choice.id}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 text-sm text-ink-body hover:bg-surface-raised"
            >
              <input
                type="radio"
                name={`${id}-reason`}
                checked={reason === choice.id}
                onChange={() => setReason(choice.id)}
                className="h-4 w-4 shrink-0"
              />
              {choice.label}
            </label>
          ))}
        </fieldset>
        <label className="block text-sm text-ink-body">
          {reason === 'other' ? 'What happened?' : 'Anything to add? (optional)'}
          <textarea
            value={note}
            rows={2}
            maxLength={REPORT_NOTE_MAX}
            disabled={busy}
            onChange={(event) => setNote(event.target.value)}
            className="mt-1.5 block w-full resize-none rounded-xl border border-surface-border bg-surface-sunken px-3 py-2.5 text-sm text-ink"
          />
        </label>
        <p className="text-xs text-ink-muted">
          {SENT_ALONG[target.context]} They are not told who reported them.
        </p>
        {error ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !reason || noteMissing}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            Send report
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function ReportButton({
  title,
  target,
  quote,
  className = 'btn-ghost !px-3 !py-1.5 text-sm',
  iconOnly = false,
}: {
  /** Names what is reported: it is also the button's label for screen readers. */
  title: string;
  target: ReportTarget;
  quote?: string;
  className?: string;
  iconOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={title}
        title={iconOnly ? title : undefined}
        className={className}
      >
        <Flag className="h-4 w-4" aria-hidden />
        {iconOnly ? null : <span>Report</span>}
      </button>
      {open ? (
        <ReportDialog title={title} target={target} quote={quote} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
