import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { AdminHeader } from '@/components/admin/admin-header';
import { ModerationButton } from '@/components/admin/moderation-actions';
import { timeAgo } from '@/lib/friends-feed';
import { feedbackList, type FeedbackRow } from '@/lib/server/feedback';
import { currentModerator } from '@/lib/server/moderators';
import { reportsWaiting } from '@/lib/server/reports';

export const metadata: Metadata = { title: 'Feedback', robots: { index: false } };
export const dynamic = 'force-dynamic';

function About({ row }: { row: FeedbackRow }) {
  return (
    <p className="text-sm text-ink-muted [overflow-wrap:anywhere]">
      <Link
        translate="no"
        href={`/profile?userId=${encodeURIComponent(row.user.id)}`}
        className="font-semibold text-ink-accent hover:underline"
      >
        {row.user.username}
      </Link>
      {[timeAgo(row.createdAt.toISOString()), row.page, row.device]
        .filter(Boolean)
        .map((part) => ` · ${part}`)
        .join('')}
    </p>
  );
}

/** What players wrote with "Send feedback". Everyone but the owner gets the 404 page. */
export default async function AdminFeedbackPage() {
  if (!(await currentModerator())) notFound();
  const [{ waiting, closed }, reports] = await Promise.all([feedbackList(), reportsWaiting()]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <AdminHeader
        page="feedback"
        waiting={reports}
        title="Feedback"
        intro="What players wrote with Send feedback, in the menu."
      />

      {waiting.length === 0 ? (
        <p className="panel p-5 text-sm text-ink-muted">Nothing new to read.</p>
      ) : (
        <ul className="space-y-3">
          {waiting.map((row) => (
            <li key={row.id} className="panel space-y-3 p-4 sm:p-5">
              <p className="whitespace-pre-wrap break-words text-ink-body">{row.message}</p>
              <About row={row} />
              <div className="flex flex-wrap gap-2">
                <ModerationButton
                  action={{ action: 'close_feedback', feedbackId: row.id }}
                  label="Done"
                  done="Moved to Done."
                />
                <a
                  href={`mailto:${row.user.email}?subject=${encodeURIComponent('Your WikiDecks feedback')}`}
                  className="btn-ghost !px-3 !py-1.5 text-sm"
                >
                  Answer by email
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}

      {closed.length > 0 ? (
        <section aria-labelledby="closed" className="panel overflow-hidden">
          <h2 id="closed" className="panel-header font-semibold text-ink">
            Done
          </h2>
          <ul className="divide-y divide-surface-border">
            {closed.map((row) => (
              <li key={row.id} className="space-y-1 px-5 py-4 text-sm">
                <p className="whitespace-pre-wrap break-words text-ink-secondary">{row.message}</p>
                <About row={row} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
