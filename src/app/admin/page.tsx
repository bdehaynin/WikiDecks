import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { AdminTabs } from '@/components/admin/admin-tabs';
import { TrackedLinkMaker } from '@/components/admin/tracked-link-maker';
import { SECTION_TABS, sectionTab } from '@/components/section-tabs';
import { formatNumber } from '@/lib/format';
import { currentModerator, moderatorEmails } from '@/lib/server/moderators';
import { reportsWaiting } from '@/lib/server/reports';
import { visitStats, type SourceNumbers } from '@/lib/server/visits';
import { siteOrigin } from '@/lib/site';
import { sourceName } from '@/lib/visit-source';

export const metadata: Metadata = { title: 'Visits', robots: { index: false } };
export const dynamic = 'force-dynamic';

const PERIODS = [7, 30, 90];

function percent(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : '-';
}

/** "3 of 12", or a dash while no signup is old enough to tell. */
function outOf(part: number, whole: number): string {
  return whole > 0 ? `${formatNumber(part)} of ${formatNumber(whole)}` : '-';
}

const COLUMNS: ReadonlyArray<{ label: string; value: (row: SourceNumbers) => string }> = [
  { label: 'Visits', value: (row) => formatNumber(row.visits) },
  { label: 'First packs', value: (row) => formatNumber(row.firstPacks) },
  { label: 'Signups', value: (row) => formatNumber(row.signups) },
  { label: 'Opened a pack', value: (row) => outOf(row.opened, row.signups) },
  { label: 'Back next day', value: (row) => outOf(row.day1, row.day1Of) },
  { label: 'Back on day 7', value: (row) => outOf(row.day7, row.day7Of) },
];

function Tile({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="panel p-4">
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="mt-1 text-2xl font-bold tabular-nums text-ink">{value}</dd>
      <dd className="mt-0.5 text-sm text-ink-muted">{detail}</dd>
    </div>
  );
}

/** Where players come from and whether they stay. Everyone but the owner gets the 404 page. */
export default async function AdminVisitsPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  if (!(await currentModerator())) notFound();
  const asked = Number((await searchParams).days);
  const days = PERIODS.includes(asked) ? asked : 30;
  const [{ sources, total, unpaidSignups }, waiting] = await Promise.all([
    visitStats(days, moderatorEmails()),
    reportsWaiting(),
  ]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Visits</h1>
        <AdminTabs page="visits" waiting={waiting} />
      </header>

      <nav aria-label="Period" className={SECTION_TABS}>
        {PERIODS.map((period) => (
          <Link
            key={period}
            href={`/admin?days=${period}`}
            aria-current={period === days ? 'page' : undefined}
            className={sectionTab(period === days)}
          >
            {period} days
          </Link>
        ))}
      </nav>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile
          label="First packs"
          value={formatNumber(total.firstPacks)}
          detail={
            total.visits > 0
              ? `${percent(total.firstPacks, total.visits)} of ${formatNumber(total.visits)} ${total.visits === 1 ? 'visit' : 'visits'}`
              : 'No visit yet'
          }
        />
        <Tile
          label="Signups"
          value={formatNumber(total.signups)}
          detail={
            total.signups > 0
              ? `${percent(unpaidSignups, total.signups)} without ads`
              : 'Nobody yet in this period'
          }
        />
        <Tile
          label="Back next day"
          value={percent(total.day1, total.day1Of)}
          detail={total.day1Of > 0 ? outOf(total.day1, total.day1Of) : 'Too early to tell'}
        />
        <Tile
          label="Back on day 7"
          value={percent(total.day7, total.day7Of)}
          detail={total.day7Of > 0 ? outOf(total.day7, total.day7Of) : 'Too early to tell'}
        />
      </dl>

      <section className="panel overflow-hidden" aria-labelledby="sources">
        <h2 id="sources" className="panel-header font-semibold text-ink">
          By source
        </h2>
        {sources.length === 0 ? (
          <p className="p-5 text-sm text-ink-muted">Nothing counted yet in this period.</p>
        ) : (
          <>
            <table className="hidden w-full text-sm lg:table">
              <thead>
                <tr className="text-left text-ink-muted">
                  <th scope="col" className="px-5 py-3 font-medium">
                    Source
                  </th>
                  {COLUMNS.map(({ label }) => (
                    <th key={label} scope="col" className="px-3 py-3 text-right font-medium">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sources.map((row) => (
                  <tr key={row.source} className="border-t border-surface-border">
                    <th
                      scope="row"
                      className="break-words px-5 py-3 text-left font-medium text-ink"
                    >
                      {sourceName(row.source)}
                    </th>
                    {COLUMNS.map(({ label, value }) => (
                      <td key={label} className="px-3 py-3 text-right tabular-nums text-ink-body">
                        {value(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-surface-border lg:hidden">
              {sources.map((row) => (
                <li key={row.source} className="p-4">
                  <h3 className="break-words font-medium text-ink">{sourceName(row.source)}</h3>
                  <dl className="mt-2 grid grid-cols-3 gap-3 text-sm">
                    {COLUMNS.map(({ label, value }) => (
                      <div key={label}>
                        <dt className="text-xs text-ink-muted">{label}</dt>
                        <dd className="tabular-nums text-ink-body">{value(row)}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <TrackedLinkMaker origin={siteOrigin()} />

      <section className="panel space-y-2 p-5 text-sm leading-relaxed text-ink-body">
        <h2 className="font-semibold text-ink">How to read this</h2>
        <p>
          A visit is one arrival by someone without an account. &ldquo;Direct or unknown&rdquo; is a
          typed address or an app that does not say where the link was, such as Discord or a private
          message: a link made above fixes that.
        </p>
        <p>
          The next day counts only signups at least 2 days old, and day 7 those at least 8 days old.
          Computer players and your own account are left out.
        </p>
      </section>
    </div>
  );
}
