import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { AdminHeader } from '@/components/admin/admin-header';
import { ModerationButton, SuspendButton } from '@/components/admin/moderation-actions';
import { timeAgo } from '@/lib/friends-feed';
import { isSuspended, reasonLabel, REPORT_NOTE_MAX } from '@/lib/moderation';
import { currentModerator } from '@/lib/server/moderators';
import {
  REMOVABLE,
  reportQueue,
  reportsWaiting,
  searchPlayers,
  suspendedPlayers,
  type EvidenceLine,
  type ModeratedPlayer,
  type ReportRow,
} from '@/lib/server/reports';

export const metadata: Metadata = { title: 'Reports', robots: { index: false } };
export const dynamic = 'force-dynamic';

const ABOUT: Record<string, string> = {
  profile: 'Profile',
  message: 'Private messages',
  guild_message: 'Guild message',
  guild: 'Guild',
};

const OUTCOME: Record<string, string> = {
  suspended: 'Suspended',
  removed: 'Removed',
  suspended_removed: 'Suspended and removed',
  dismissed: 'Nothing wrong',
};

const REMOVES: Record<string, { label: string; body: string }> = {
  profile: {
    label: 'Reset profile',
    body: 'Their username becomes a neutral one, and their bio, picture and gallery names are erased.',
  },
  guild_message: { label: 'Delete message', body: 'The message disappears from the guild chat.' },
  guild: {
    label: 'Reset guild name',
    body: 'The guild gets a neutral name and tag, and its description is erased.',
  },
};

const day = (date: Date) =>
  `${date.toLocaleString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })} UTC`;

function PlayerLink({ id, username }: { id: string; username: string }) {
  return (
    <Link
      translate="no"
      href={`/profile?userId=${encodeURIComponent(id)}`}
      className="font-semibold text-ink-accent [overflow-wrap:anywhere] hover:underline"
    >
      {username}
    </Link>
  );
}

function historyLine({ action, reason, until }: ModeratedPlayer['moderationActions'][number]) {
  if (action === 'lift') return 'Suspension ended early';
  if (action === 'remove') return `Content removed: ${reasonLabel(reason)}`;
  return `Suspended ${until ? `until ${day(until)}` : 'until you end it'}: ${reasonLabel(reason)}`;
}

/** What was decided about this player before: the second insult weighs more than the first. */
function History({ player }: { player: ModeratedPlayer }) {
  if (player.moderationActions.length === 0) return null;
  return (
    <details className="text-sm text-ink-secondary">
      <summary className="cursor-pointer text-ink-muted">
        Decisions so far ({player.moderationActions.length})
      </summary>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {player.moderationActions.map((entry) => (
          <li key={entry.createdAt.toISOString()}>
            {day(entry.createdAt)}: {historyLine(entry)}
          </li>
        ))}
      </ul>
    </details>
  );
}

function SuspendOrLift({ player, reason }: { player: ModeratedPlayer; reason?: string }) {
  return isSuspended(player) ? (
    <ModerationButton
      action={{ action: 'lift', userId: player.id }}
      label="End suspension"
      done={`${player.username} can play again.`}
    />
  ) : (
    <SuspendButton
      userId={player.id}
      username={player.username}
      reason={reason}
      paysPro={Boolean(player.stripeSubscriptionId)}
    />
  );
}

function PlayerRow({ player }: { player: ModeratedPlayer }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
      <div className="min-w-0 space-y-0.5">
        <PlayerLink id={player.id} username={player.username} />
        <p className="text-sm text-ink-muted [overflow-wrap:anywhere]">
          {player.email} · joined {day(player.createdAt)}
        </p>
        {isSuspended(player) ? (
          <p className="text-sm text-ink-secondary">
            Suspended{' '}
            {player.suspendedUntil ? `until ${day(player.suspendedUntil)}` : 'until you end it'}:{' '}
            {reasonLabel(player.suspensionReason)}
          </p>
        ) : null}
        <History player={player} />
      </div>
      <SuspendOrLift player={player} />
    </li>
  );
}

function RemoveButton({ report }: { report: ReportRow }) {
  const removes = REMOVES[report.context];
  if (!removes || !REMOVABLE.includes(report.context)) return null;
  return (
    <ModerationButton
      action={{ action: 'remove', reportId: report.id }}
      label={removes.label}
      done="Removed."
      confirm={{ title: `${removes.label}?`, body: removes.body }}
    />
  );
}

function ReportCard({ report }: { report: ReportRow }) {
  const { reported, reporter } = report;
  return (
    <li className="panel space-y-3 p-4 sm:p-5">
      <div>
        <h3 className="font-semibold text-ink">{reasonLabel(report.reason)}</h3>
        <p className="text-sm text-ink-muted">
          {ABOUT[report.context] ?? report.context} of{' '}
          <PlayerLink id={reported.id} username={reported.username} />, reported by{' '}
          {reporter ? (
            <PlayerLink id={reporter.id} username={reporter.username} />
          ) : (
            'a deleted account'
          )}
          , {timeAgo(report.createdAt.toISOString())}
        </p>
      </div>
      {report.note ? (
        <p className="whitespace-pre-wrap break-words text-sm text-ink-body">“{report.note}”</p>
      ) : null}
      <dl className="max-h-72 space-y-2 overflow-y-auto rounded-lg bg-surface-sunken p-3 text-sm">
        {(report.evidence as unknown as EvidenceLine[]).map((line, index) => (
          <div key={index}>
            <dt className="text-xs text-ink-muted">{line.label}</dt>
            <dd translate="no" className="whitespace-pre-wrap break-words text-ink-body">
              {line.text}
            </dd>
          </div>
        ))}
      </dl>
      <History player={reported} />
      <div className="flex flex-wrap gap-2">
        <SuspendOrLift player={reported} reason={report.reason} />
        <RemoveButton report={report} />
        <ModerationButton
          action={{ action: 'dismiss', reportId: report.id }}
          label="Nothing wrong"
          done="Report closed."
        />
      </div>
    </li>
  );
}

/** Reports to answer, suspended players and a search. Everyone but the owner gets the 404 page. */
export default async function AdminReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  if (!(await currentModerator())) notFound();
  const { q } = await searchParams;
  const query = typeof q === 'string' ? q.slice(0, REPORT_NOTE_MAX).trim() : '';
  const [{ waiting, closed }, count, suspended, found] = await Promise.all([
    reportQueue(),
    reportsWaiting(),
    suspendedPlayers(),
    searchPlayers(query),
  ]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <AdminHeader
        page="reports"
        waiting={count}
        title="Reports"
        intro="What players reported with the Report button, and the accounts you suspended."
      />

      <section aria-labelledby="waiting" className="space-y-3">
        <h2 id="waiting" className="font-semibold text-ink">
          Reports to answer
        </h2>
        {waiting.length === 0 ? (
          <p className="panel p-5 text-sm text-ink-muted">
            Nothing to answer. When a player reports someone, it shows up here.
          </p>
        ) : (
          <>
            <p className="text-sm text-ink-muted">
              Read what was reported, then suspend the player, erase what they wrote, or choose
              Nothing wrong to close the report.
            </p>
            <ul className="space-y-3">
              {waiting.map((report) => (
                <ReportCard key={report.id} report={report} />
              ))}
            </ul>
          </>
        )}
      </section>

      <section aria-labelledby="players" className="panel overflow-hidden">
        <h2 id="players" className="panel-header font-semibold text-ink">
          Find a player
        </h2>
        <p className="px-5 pt-4 text-sm text-ink-muted">
          To suspend someone nobody reported, or to see what you decided about them before.
        </p>
        <form action="/admin/reports" className="flex gap-2 px-5 py-4">
          <input
            type="search"
            name="q"
            defaultValue={query}
            aria-label="Username or email"
            placeholder="Username or email"
            className="min-w-0 flex-1 rounded-xl border border-surface-border bg-surface-sunken px-3 py-2.5 text-sm text-ink"
          />
          <button type="submit" className="btn-ghost">
            Search
          </button>
        </form>
        {found.length > 0 ? (
          <ul className="divide-y divide-surface-border border-t border-surface-border">
            {found.map((player) => (
              <PlayerRow key={player.id} player={player} />
            ))}
          </ul>
        ) : query ? (
          <p className="px-5 pb-4 text-sm text-ink-muted">No player found.</p>
        ) : null}
      </section>

      <section aria-labelledby="suspended" className="panel overflow-hidden">
        <h2 id="suspended" className="panel-header font-semibold text-ink">
          Suspended now
        </h2>
        {suspended.length === 0 ? (
          <p className="p-5 text-sm text-ink-muted">Nobody is suspended.</p>
        ) : (
          <ul className="divide-y divide-surface-border">
            {suspended.map((player) => (
              <PlayerRow key={player.id} player={player} />
            ))}
          </ul>
        )}
      </section>

      {closed.length > 0 ? (
        <section aria-labelledby="closed" className="panel overflow-hidden">
          <h2 id="closed" className="panel-header font-semibold text-ink">
            Already answered
          </h2>
          <ul className="divide-y divide-surface-border">
            {closed.map((report) => (
              <li
                key={report.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-sm"
              >
                <p className="min-w-0 text-ink-secondary">
                  <PlayerLink id={report.reported.id} username={report.reported.username} />:{' '}
                  {reasonLabel(report.reason)} ({ABOUT[report.context] ?? report.context}).{' '}
                  <span className="text-ink-muted">
                    {OUTCOME[report.outcome ?? ''] ?? 'Closed'}
                    {report.closedAt ? `, ${timeAgo(report.closedAt.toISOString())}` : null}
                  </span>
                </p>
                {/* The suspension closed the report, but what was written is still there. */}
                {report.outcome === 'suspended' ? <RemoveButton report={report} /> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
