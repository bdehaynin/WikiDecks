import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { AdminHeader } from '@/components/admin/admin-header';
import { currentModerator } from '@/lib/server/moderators';
import { reportsWaiting } from '@/lib/server/reports';
import { arrangedTransfers } from '@/lib/server/transfers';
import { SIGNAL_DAYS } from '@/lib/transfer-signals';

export const metadata: Metadata = { title: 'Transfers', robots: { index: false } };
export const dynamic = 'force-dynamic';

const joined = (date: Date) =>
  date.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

/** Exchanges between players that look arranged. Everyone but the owner gets the 404 page. */
export default async function AdminTransfersPage() {
  if (!(await currentModerator())) notFound();
  const [signals, waiting] = await Promise.all([arrangedTransfers(), reportsWaiting()]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <AdminHeader
        page="transfers"
        waiting={waiting}
        title="Transfers"
        intro="Exchanges between players that look arranged."
      />

      <section aria-labelledby="signals" className="panel overflow-hidden">
        <h2 id="signals" className="panel-header font-semibold text-ink">
          Worth a look, last {SIGNAL_DAYS} days
        </h2>
        <p className="px-5 pt-4 text-sm text-ink-muted">
          These exchanges can be arranged, or just good friends. Nothing is blocked from here.
        </p>
        {signals.length === 0 ? (
          <p className="p-5 text-sm text-ink-secondary">Nothing unusual.</p>
        ) : (
          <ul className="mt-2 divide-y divide-surface-border">
            {signals.map(({ players, reasons }) => (
              <li
                key={players.map((player) => player.id).join(' ')}
                className="space-y-2 px-5 py-4"
              >
                <ul className="flex flex-wrap gap-x-6 gap-y-1">
                  {players.map((player) => (
                    <li key={player.id} className="min-w-0 text-sm text-ink-muted">
                      <Link
                        translate="no"
                        href={`/admin/reports?q=${encodeURIComponent(player.username)}`}
                        className="font-semibold text-ink-accent [overflow-wrap:anywhere] hover:underline"
                      >
                        {player.username}
                      </Link>{' '}
                      joined {joined(player.createdAt)},{' '}
                      <Link
                        href={`/admin/coins?q=${encodeURIComponent(player.username)}`}
                        className="underline"
                      >
                        coin history
                      </Link>
                    </li>
                  ))}
                </ul>
                <ul className="list-disc space-y-0.5 pl-5 text-sm text-ink-secondary">
                  {reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
