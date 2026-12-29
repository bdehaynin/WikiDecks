'use client';

/**
 * components/admin/tracked-link-maker.tsx
 * ---------------------------------------------------------------------------
 * Makes the link to give one streamer, post or ad, so the people it brings are
 * counted on a line of their own.
 */

import { useId, useState } from 'react';
import { Copy } from 'lucide-react';

import { useToast } from '@/components/toast-provider';
import { linkName, trackedLink } from '@/lib/visit-source';

export function TrackedLinkMaker({ origin }: { origin: string }) {
  const id = useId();
  const { notify } = useToast();
  const [name, setName] = useState('');
  const [paid, setPaid] = useState(false);
  const link = linkName(name) ? trackedLink(origin, name, paid) : '';

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      notify('Link copied.', 'success');
    } catch {
      notify('Could not copy. Select the link and copy it.', 'error');
    }
  }

  return (
    <section className="panel space-y-5 p-5" aria-labelledby={`${id}-title`}>
      <div>
        <h2 id={`${id}-title`} className="font-semibold text-ink">
          Find out who a creator, a post or an ad brings
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          Give each one its own link to WikiDecks. Everyone who arrives through it is counted on its
          own line in the list above.
        </p>
        <p className="mt-2 text-sm text-ink-muted">
          Example: you give the streamer Alex a link named alex. After the stream, the alex line
          shows how many visits and signups Alex brought.
        </p>
      </div>
      <div className="space-y-3">
        <label className="block text-sm font-medium text-ink">
          1. Name the link
          <input
            type="text"
            value={name}
            maxLength={40}
            autoComplete="off"
            placeholder="alex"
            onChange={(event) => setName(event.target.value)}
            className="mt-1.5 w-full rounded-xl border border-surface-border bg-surface-sunken px-3 py-2.5 text-sm font-normal text-ink placeholder:text-ink-muted"
          />
        </label>
        <label className="flex min-h-[2.75rem] items-center gap-3 text-sm text-ink-body">
          <input
            type="checkbox"
            checked={paid}
            onChange={(event) => setPaid(event.target.checked)}
            className="h-4 w-4 shrink-0"
          />
          I am paying for this one, so mark it as paid
        </label>
      </div>
      <div>
        <p className="text-sm font-medium text-ink">2. Copy it and send it</p>
        {link ? (
          <div className="mt-1.5 flex flex-col gap-3 sm:flex-row sm:items-center">
            <output className="min-w-0 flex-1 select-all break-all rounded-lg bg-surface-sunken px-3 py-2 text-sm text-ink">
              {link}
            </output>
            <button type="button" onClick={() => void copy()} className="btn-primary">
              <Copy className="h-4 w-4" aria-hidden />
              Copy link
            </button>
          </div>
        ) : (
          <p className="mt-1 text-sm text-ink-muted">Your link shows here once it has a name.</p>
        )}
      </div>
      <div>
        <p className="text-sm font-medium text-ink">3. See who came</p>
        <p className="mt-1 text-sm text-ink-muted">
          Its line appears in the list above after the first visit.
        </p>
      </div>
    </section>
  );
}
