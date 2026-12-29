'use client';

/**
 * components/admin/moderation-actions.tsx
 * ---------------------------------------------------------------------------
 * The buttons of `/admin/reports`: suspend, end a suspension, remove, close. Each one
 * asks the server, then reads the page again.
 */

import { useId, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { ModalShell } from '@/components/modal-shell';
import { useToast } from '@/components/toast-provider';
import { errorMessage, moderate, type ModerationRequest } from '@/lib/api-client';
import {
  isReportReason,
  REPORT_REASONS,
  SUSPENSION_LENGTHS,
  type ReportReason,
  type SuspensionLength,
} from '@/lib/moderation';

const SMALL = '!px-3 !py-1.5 text-sm';

function useModeration() {
  const router = useRouter();
  const { notify } = useToast();
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  async function run(action: ModerationRequest, done: string): Promise<boolean> {
    setSending(true);
    try {
      await moderate(action);
      notify(done, 'success');
      startRefresh(() => router.refresh());
      return true;
    } catch (cause) {
      notify(errorMessage(cause, 'Could not save that. Try again.'));
      return false;
    } finally {
      setSending(false);
    }
  }
  return { busy: sending || refreshing, run };
}

/** Close, remove or end a suspension: one click, or two when `confirm` explains what it does. */
export function ModerationButton({
  action,
  label,
  done,
  confirm,
}: {
  action: ModerationRequest;
  label: string;
  done: string;
  confirm?: { title: string; body: ReactNode };
}) {
  const { busy, run } = useModeration();
  const [asking, setAsking] = useState(false);
  const send = async () => {
    if (await run(action, done)) setAsking(false);
  };
  return (
    <>
      <button
        type="button"
        disabled={busy}
        className={`btn-ghost ${SMALL}`}
        onClick={() => (confirm ? setAsking(true) : void send())}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
        {label}
      </button>
      {asking && confirm ? (
        <ConfirmDialog
          title={confirm.title}
          confirmLabel={label}
          danger
          busy={busy}
          onConfirm={() => void send()}
          onCancel={() => setAsking(false)}
        >
          {confirm.body}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

export function SuspendButton({
  userId,
  username,
  reason: reported,
  paysPro,
}: {
  userId: string;
  username: string;
  /** Why they were reported, chosen to begin with. */
  reason?: string;
  /** Pays for PRO by subscription, which a suspension does not stop. */
  paysPro: boolean;
}) {
  const id = useId();
  const { busy, run } = useModeration();
  const [open, setOpen] = useState(false);
  const [length, setLength] = useState<SuspensionLength>('day');
  const [reason, setReason] = useState<ReportReason>(
    isReportReason(reported) ? reported : 'insults',
  );

  async function suspend(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (await run({ action: 'suspend', userId, length, reason }, `${username} is suspended.`)) {
      setOpen(false);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={busy}
        className={`btn-danger ${SMALL}`}
        onClick={() => setOpen(true)}
      >
        Suspend
      </button>
      {open ? (
        <ModalShell
          title={`Suspend ${username}?`}
          onClose={() => (busy ? undefined : setOpen(false))}
        >
          <form onSubmit={suspend} className="space-y-4 text-sm text-ink-body">
            <fieldset disabled={busy}>
              <legend className="mb-1 font-medium text-ink">For how long?</legend>
              {SUSPENSION_LENGTHS.map((choice) => (
                <label
                  key={choice.id}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-surface-raised"
                >
                  <input
                    type="radio"
                    name={`${id}-length`}
                    checked={length === choice.id}
                    onChange={() => setLength(choice.id)}
                    className="h-4 w-4 shrink-0"
                  />
                  {choice.label}
                </label>
              ))}
            </fieldset>
            <label className="block font-medium text-ink">
              Reason
              <select
                value={reason}
                disabled={busy}
                onChange={(event) => setReason(event.target.value as ReportReason)}
                className="mt-1.5 block w-full rounded-xl border border-surface-border bg-surface-sunken px-3 py-2.5 text-sm font-normal text-ink"
              >
                {REPORT_REASONS.map((choice) => (
                  <option key={choice.id} value={choice.id}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </label>
            <ul className="list-disc space-y-1 pl-5 text-ink-secondary">
              <li>They are signed out everywhere and told why by email.</li>
              <li>
                Their open trades, challenges and listings without bids are cancelled. Auctions with
                bids run to the end.
              </li>
              <li>Their battles in progress are lost.</li>
              <li>They keep their cards and WikiCoins.</li>
              {paysPro ? (
                <li className="font-medium text-ink">
                  They pay for PRO every month: cancel it in Stripe if they should stop paying.
                </li>
              ) : null}
            </ul>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="btn-ghost"
                disabled={busy}
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" className="btn-danger" disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                Suspend
              </button>
            </div>
          </form>
        </ModalShell>
      ) : null}
    </>
  );
}
