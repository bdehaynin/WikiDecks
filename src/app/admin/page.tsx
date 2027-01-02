import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { AdminHeader } from '@/components/admin/admin-header';
import { TrackedLinkMaker } from '@/components/admin/tracked-link-maker';
import { SECTION_TABS, sectionTab } from '@/components/section-tabs';
import { formatNumber } from '@/lib/format';
import { timeAgo } from '@/lib/friends-feed';
import { currentModerator, moderatorEmails } from '@/lib/server/moderators';
import { ownerWaiting } from '@/lib/server/reports';
import {
  newestPlayers,
  visitStats,
  type NewestPlayer,
  type SourceNumbers,
} from '@/lib/server/visits';
import { siteOrigin } from '@/lib/site';
import { sourceHint, sourceName } from '@/lib/visit-source';

export const metadata: Metadata = { title: 'Visits', robots: { index: false } };
export const dynamic = 'force-dynamic';

const PERIODS = [7, 30, 90];

/** "29.5%", rounded down so that a target never looks reached when it is not. */
function percent(part: number, whole: number): string {
  return `${Math.floor((part * 1000) / whole) / 10}%`;
}

/** "25% of visits", or nothing while there is nothing to compare with. */
function shareOfVisits(part: number, visits: number): string | null {
  return visits > 0 && part <= visits ? `${percent(part, visits)} of visits` : null;
}

/** "3 of 12", and its share, once signups are old enough to tell. */
function CameBack({ part, whole, opened }: { part: number; whole: number; opened: number }) {
  if (whole === 0) return opened > 0 ? 'Too early' : '-';
  return (
    <>
      {formatNumber(part)} of {formatNumber(whole)}
      <span className="block text-xs text-ink-muted">{percent(part, whole)}</span>
    </>
  );
}

const COLUMNS: ReadonlyArray<{ label: string; value: (row: SourceNumbers) => ReactNode }> = [
  { label: 'Visits', value: (row) => formatNumber(row.visits) },
  { label: 'Opened a pack', value: (row) => formatNumber(row.firstPacks) },
  { label: 'Signed up', value: (row) => formatNumber(row.signups) },
  {
    label: 'Back the next day',
    value: (row) => (
      <CameBack part={row.day1} whole={row.day1Of} opened={Math.min(row.signups, row.firstPacks)} />
    ),
  },
  {
    label: 'Back within a week',
    value: (row) => (
      <CameBack part={row.week} whole={row.day7Of} opened={Math.min(row.signups, row.firstPacks)} />
    ),
  },
  {
    label: 'Back on day 7',
    value: (row) => (
      <CameBack part={row.day7} whole={row.day7Of} opened={Math.min(row.signups, row.firstPacks)} />
    ),
  },
  { label: 'Played with someone', value: (row) => formatNumber(row.social) },
];

function Step({
  label,
  explained,
  value,
  detail,
}: {
  label: string;
  explained: string;
  value: string;
  detail?: string | null;
}) {
  return (
    <li className="flex items-center justify-between gap-4 px-5 py-4">
      <div className="min-w-0">
        <h3 className="font-medium text-ink">{label}</h3>
        <p className="mt-0.5 text-sm text-ink-muted">{explained}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-2xl font-bold tabular-nums text-ink">{value}</p>
        {detail ? <p className="text-xs text-ink-muted">{detail}</p> : null}
      </div>
    </li>
  );
}

function ReturnStep({
  label,
  explained,
  back,
  of,
  wait,
}: {
  label: string;
  explained: string;
  back: number;
  /** Players with a first pack who signed up long enough ago to tell. */
  of: number;
  /** Days after a signup before it counts here. */
  wait: number;
}) {
  return of > 0 ? (
    <Step
      label={label}
      explained={explained}
      value={percent(back, of)}
      detail={`${formatNumber(back)} of ${formatNumber(of)} players`}
    />
  ) : (
    <Step
      label={label}
      explained={`${explained} The first number comes ${wait} days after someone signs up.`}
      value="-"
      detail="Too early"
    />
  );
}

function Source({ source, as: Name = 'span' }: { source: string; as?: 'span' | 'h3' }) {
  const hint = sourceHint(source);
  return (
    <>
      <Name className="block break-words font-medium text-ink">{sourceName(source)}</Name>
      {hint ? (
        <span className="mt-0.5 block text-sm font-normal text-ink-muted">{hint}</span>
      ) : null}
    </>
  );
}

/** "12 packs, 1 battle, 2 friends": only what the player has done. */
function soFar(player: NewestPlayer): string {
  const done = (
    [
      [player.packs, 'pack'],
      [player.battles, 'battle'],
      [player.trades, 'trade'],
      [player.bids, 'bid'],
      [player.lots, 'card put up for auction', 'cards put up for auction'],
      [player.friends, 'friend'],
    ] as const
  )
    .filter(([count]) => count > 0)
    .map(([count, one, many = `${one}s`]) => `${formatNumber(count)} ${count === 1 ? one : many}`);
  return done.join(', ') || 'Nothing yet';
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
  const [{ sources, total, unpaidSignups }, newest, waiting] = await Promise.all([
    visitStats(days, moderatorEmails()),
    newestPlayers(moderatorEmails()),
    ownerWaiting(),
  ]);
  const paidSignups = total.signups - unpaidSignups;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <AdminHeader
        page="visits"
        waiting={waiting}
        title="Visits"
        intro="Where new players come from, and whether they stay."
      />

      <section className="panel overflow-hidden" aria-labelledby="journey">
        <div className="panel-header flex flex-wrap items-center justify-between gap-3">
          <h2 id="journey" className="font-semibold text-ink">
            From first visit to regular player
          </h2>
          <nav aria-label="Period" className={SECTION_TABS}>
            {PERIODS.map((period) => (
              <Link
                key={period}
                href={`/admin?days=${period}`}
                aria-current={period === days ? 'page' : undefined}
                className={sectionTab(period === days)}
              >
                Last {period} days
              </Link>
            ))}
          </nav>
        </div>
        <ol className="divide-y divide-surface-border">
          <Step
            label="Visited"
            explained="Someone without an account arrived on the site."
            value={formatNumber(total.visits)}
          />
          <Step
            label="Opened a pack"
            explained="They opened their first pack, before or after signing up."
            value={formatNumber(total.firstPacks)}
            detail={shareOfVisits(total.firstPacks, total.visits)}
          />
          <Step
            label="Signed up"
            explained={
              paidSignups > 0
                ? `They created an account. ${formatNumber(paidSignups)} of them came from a link you paid for.`
                : 'They created an account.'
            }
            value={formatNumber(total.signups)}
            detail={shareOfVisits(total.signups, total.visits)}
          />
          <ReturnStep
            label="Came back the next day"
            explained="They opened a pack, battled, bid or traded the day after signing up."
            back={total.day1}
            of={total.day1Of}
            wait={2}
          />
          <ReturnStep
            label="Came back within a week"
            explained="They played on at least one of the 7 days after signing up."
            back={total.week}
            of={total.day7Of}
            wait={8}
          />
          <ReturnStep
            label="Came back on day 7"
            explained="They played on the 7th day after signing up."
            back={total.day7}
            of={total.day7Of}
            wait={8}
          />
          <Step
            label="Played with someone"
            explained="They finished a trade or a battle with another real player."
            value={formatNumber(total.social)}
            detail={
              total.signups > 0 ? `of ${formatNumber(total.signups)} who signed up` : undefined
            }
          />
        </ol>
      </section>

      <section className="panel overflow-hidden" aria-labelledby="sources">
        <div className="panel-header">
          <div>
            <h2 id="sources" className="font-semibold text-ink">
              Where they come from
            </h2>
            <p className="mt-1 text-sm text-ink-muted">
              One line per site or link, the one that brings the most players first.
            </p>
          </div>
        </div>
        {sources.length === 0 ? (
          <p className="p-5 text-sm text-ink-muted">Nobody came in the last {days} days.</p>
        ) : (
          <>
            <table className="hidden w-full text-sm lg:table">
              <thead className="text-xs text-ink-muted">
                <tr>
                  <th scope="col" className="px-5 py-3 text-left font-medium">
                    Site or link
                  </th>
                  {COLUMNS.map(({ label }) => (
                    <th
                      key={label}
                      scope="col"
                      className="px-3 py-3 text-right font-medium last:pr-5"
                    >
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sources.map((row) => (
                  <tr key={row.source} className="border-t border-surface-border">
                    <th scope="row" className="max-w-xs px-5 py-3 text-left">
                      <Source source={row.source} />
                    </th>
                    {COLUMNS.map(({ label, value }) => (
                      <td
                        key={label}
                        className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-ink-body last:pr-5"
                      >
                        {value(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-surface-border lg:hidden">
              {sources.map((row) => (
                <li key={row.source} className="px-5 py-4">
                  <Source source={row.source} as="h3" />
                  <dl className="mt-3 grid grid-cols-3 gap-3 text-sm">
                    {/* Nobody can come back before anybody signed up. */}
                    {COLUMNS.slice(0, row.signups > 0 ? undefined : 3).map(({ label, value }) => (
                      <div key={label}>
                        <dt className="text-xs text-ink-muted">{label}</dt>
                        <dd className="tabular-nums text-ink">{value(row)}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="panel overflow-hidden" aria-labelledby="newest">
        <h2 id="newest" className="panel-header font-semibold text-ink">
          Newest players
        </h2>
        {newest.length === 0 ? (
          <p className="p-5 text-sm text-ink-muted">Nobody signed up yet.</p>
        ) : (
          <ul className="divide-y divide-surface-border">
            {newest.map((player) => (
              <li
                key={player.id}
                className="flex flex-col gap-x-6 gap-y-0.5 px-5 py-3 text-sm sm:flex-row sm:items-baseline sm:justify-between"
              >
                <div className="min-w-0">
                  <Link
                    translate="no"
                    href={`/profile?userId=${encodeURIComponent(player.id)}`}
                    className="font-semibold text-ink-accent [overflow-wrap:anywhere] hover:underline"
                  >
                    {player.username}
                  </Link>
                  <p className="text-xs text-ink-muted [overflow-wrap:anywhere]">
                    Signed up {timeAgo(player.createdAt)}
                    {player.source && ` · ${sourceName(player.source)}`}
                  </p>
                </div>
                <p className="text-ink-body sm:max-w-[60%] sm:text-right">{soFar(player)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <TrackedLinkMaker origin={siteOrigin()} />

      <section className="panel space-y-2 p-5 text-sm text-ink-body" aria-labelledby="counted">
        <h2 id="counted" className="font-semibold text-ink">
          Who is not counted
        </h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>You while you are signed in, and the players run by the game.</li>
          <li>For the three returns: players who never opened a pack.</li>
          <li>Players who already have an account: their visits are not new ones.</li>
          <li>Anyone who arrives through a link named test, so you can try one yourself.</li>
        </ul>
      </section>
    </div>
  );
}
