'use client';

/**
 * components/feedback-dialog.tsx
 * ---------------------------------------------------------------------------
 * "Send feedback": a few words to the site's owner, from the page they are
 * about. Mounted once in the app shell and opened by `openFeedback()`, so the
 * phone's menu can close behind it.
 */

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

import { errorMessage, sendFeedback } from '@/lib/api-client';
import { FEEDBACK_MAX } from '@/lib/feedback';
import { ModalShell } from './modal-shell';
import { useToast } from './toast-provider';

const OPEN_FEEDBACK_EVENT = 'wikidecks:open-feedback';

export function openFeedback(): void {
  window.dispatchEvent(new Event(OPEN_FEEDBACK_EVENT));
}

export function FeedbackHost() {
  const [open, setOpen] = useState(false);
  // Kept here: a tap beside the window closes it, and must not lose what was written.
  const [draft, setDraft] = useState('');
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_FEEDBACK_EVENT, show);
    return () => window.removeEventListener(OPEN_FEEDBACK_EVENT, show);
  }, []);
  return open ? (
    <FeedbackDialog message={draft} setMessage={setDraft} onClose={() => setOpen(false)} />
  ) : null;
}

function FeedbackDialog({
  message,
  setMessage,
  onClose,
}: {
  message: string;
  setMessage: (message: string) => void;
  onClose: () => void;
}) {
  const { notify } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const empty = !message.trim();

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (busy || empty) return;
    setBusy(true);
    setError(null);
    try {
      await sendFeedback(message.trim(), window.location.pathname);
      setMessage('');
      notify('Sent. Thank you!', 'success');
      onClose();
    } catch (cause) {
      setError(errorMessage(cause, 'Could not send it. Try again.'));
      setBusy(false);
    }
  }

  return (
    <ModalShell title="Send feedback" onClose={() => (busy ? undefined : onClose())}>
      <form onSubmit={send} className="space-y-4">
        <label className="block text-sm font-medium text-ink">
          Found a bug? Got an idea?
          <textarea
            value={message}
            rows={5}
            maxLength={FEEDBACK_MAX}
            disabled={busy}
            onChange={(event) => setMessage(event.target.value)}
            className="mt-1.5 block w-full resize-none rounded-xl border border-surface-border bg-surface-sunken px-3 py-2.5 text-base font-normal text-ink sm:text-sm"
          />
        </label>
        <p className="text-xs text-ink-muted">
          Sent with your username, the page you are on and your device.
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
          <button type="submit" className="btn-primary" disabled={busy || empty}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            Send
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
