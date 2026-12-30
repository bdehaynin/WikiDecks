import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { AdminHeader } from '@/components/admin/admin-header';
import { coinReasonLabel } from '@/lib/coin-ledger';
import { formatNumber } from '@/lib/format';
import {
  COIN_HISTORY_ROWS,
  COIN_TOTALS_DAYS,
  coinHistory,
  coinTotals,
} from '@/lib/server/coin-ledger';
import { currentModerator } from '@/lib/server/moderators';
import { reportsWaiting } from '@/lib/server/reports';

export const metadata: Metadata = { title: 'Coins', robots: { index: false } };
export const dynamic = 'force-dynamic';

const at = (date: Date) =>
  `${date.toLocaleString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })} UTC`;

const signed = (amount: number) => `${amount > 0 ? '+' : '-'}${formatNumber(Math.abs(amount))}`;

/** Every WikiCoins movement of the players. Everyone but the owner gets the 404 page. */
export default async function AdminCoinsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  if (!(await currentModerator())) notFound();
  const { q } = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q)?.trim() ?? '';
  const [waiting, totals, history] = await Promise.all([
    reportsWaiting(),
    coinTotals(),
    query ? coinHistory(query) : null,
  ]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <AdminHeader
        page="coins"
        waiting={waiting}
        title="Coins"
        intro="Every WikiCoins movement of the players."
      />

      <section aria-labelledby="history" className="panel overflow-hidden">
        <h2 id="history" className="panel-header font-semibold text-ink">
          A player’s history
        </h2>
        <form action="/admin/coins" className="flex gap-2 px-5 py-4">
          <input
            type="search"
            name="q"
            defaultValue={query}
            aria-label="Username"
            placeholder="Username"
            className="min-w-0 flex-1 rounded-xl border border-surface-border bg-surface-sunken px-3 py-2.5 text-sm text-ink"
          />
          <button type="submit" className="btn-ghost">
            Search
          </button>
        </form>
        {query && !history && (
          <p className="px-5 pb-5 text-sm text-ink-secondary">No player with this name.</p>
        )}
        {history && (
          <>
            <p className="px-5 pb-4 text-sm text-ink-secondary">
              <strong translate="no" className="text-ink [overflow-wrap:anywhere]">
                {history.player.username}
              </strong>{' '}
              has {formatNumber(history.player.coins)} WikiCoins.
              {history.movements.length === COIN_HISTORY_ROWS &&
                ` The last ${COIN_HISTORY_ROWS} movements are below.`}
            </p>
            <ul className="divide-y divide-surface-border border-t border-surface-border">
              {history.movements.map((move) => (
                <li
                  key={String(move.id)}
                  className="flex items-start justify-between gap-4 px-5 py-3"
                >
                  <div className="min-w-0 text-sm">
                    <p className="text-ink">{coinReasonLabel(move.reason)}</p>
                    <p className="text-xs text-ink-muted [overflow-wrap:anywhere]">
                      {at(move.createdAt)}
                      {move.ref && ` · ${move.ref}`}
                    </p>
                  </div>
                  <div className="shrink-0 text-right text-sm tabular-nums">
                    <p className="font-semibold text-ink">{signed(move.delta)}</p>
                    <p className="text-xs text-ink-muted">{formatNumber(move.balance)} left</p>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section aria-labelledby="totals" className="panel overflow-hidden">
        <h2 id="totals" className="panel-header font-semibold text-ink">
          All players, last {COIN_TOTALS_DAYS} days
        </h2>
        {totals.length === 0 ? (
          <p className="p-5 text-sm text-ink-secondary">No movement yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-xs text-ink-muted">
              <tr>
                <th scope="col" className="px-5 py-3 text-left font-medium">
                  Reason
                </th>
                <th scope="col" className="px-2 py-3 text-right font-medium">
                  Received
                </th>
                <th scope="col" className="py-3 pl-2 pr-5 text-right font-medium">
                  Paid
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-border border-t border-surface-border">
              {totals.map((row) => (
                <tr key={row.reason}>
                  <th scope="row" className="px-5 py-3 text-left font-normal text-ink">
                    {coinReasonLabel(row.reason)}
                    <span className="block text-xs text-ink-muted">
                      {formatNumber(row.movements)} {row.movements === 1 ? 'movement' : 'movements'}
                    </span>
                  </th>
                  <td className="px-2 py-3 text-right tabular-nums text-ink-secondary">
                    {formatNumber(row.received)}
                  </td>
                  <td className="py-3 pl-2 pr-5 text-right tabular-nums text-ink-secondary">
                    {formatNumber(row.paid)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
