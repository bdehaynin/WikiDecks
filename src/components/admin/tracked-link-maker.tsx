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
    <section className="panel space-y-4 p-5" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="font-semibold text-ink">
        Make a link to follow
      </h2>
      <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <label className="block text-sm text-ink-body">
          Name of the streamer, post or ad
          <input
            type="text"
            value={name}
            maxLength={40}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
            className="mt-1.5 w-full rounded-xl border border-surface-border bg-surface-sunken px-3 py-2.5 text-sm text-ink"
          />
        </label>
        <label className="flex min-h-[2.75rem] items-center gap-2 text-sm text-ink-body">
          <input
            type="checkbox"
            checked={paid}
            onChange={(event) => setPaid(event.target.checked)}
            className="h-4 w-4"
          />
          I paid for it
        </label>
      </div>
      {link ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <output className="min-w-0 flex-1 select-all break-all rounded-lg bg-surface-sunken px-3 py-2 text-sm text-ink">
            {link}
          </output>
          <button type="button" onClick={() => void copy()} className="btn-ghost">
            <Copy className="h-4 w-4" aria-hidden />
            Copy link
          </button>
        </div>
      ) : null}
    </section>
  );
}
