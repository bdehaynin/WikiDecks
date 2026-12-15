'use client';

/**
 * components/pack-odds-modal.tsx
 * ---------------------------------------------------------------------------
 * "How does it work?" dialog for the packs page (same shape as the Wiki
 * Masters one): where cards come from, what sets their rarity, how packs
 * stock and refill, then the per-card drop odds of every pack.
 *
 * Only the Standard Booster's odds are validated so far; the other packs
 * are listed behind a selector and marked provisional. All probabilities
 * are computed server-side and passed in as plain data - this component
 * only presents them. Per-card probabilities only: every table sums to 100%.
 */

import { useState } from 'react';
import { CircleHelp } from 'lucide-react';

import { BOOSTER_CAP } from '@/lib/boosters';
import { STANDARD_BOOSTER_CARD_COUNT, STANDARD_BOOSTER_DEFINITION } from '@/lib/packs';
import { TIER_LIMITS } from '@/lib/pro';
import { RARITY_CODES, RARITY_PAGEVIEW_THRESHOLDS, RARITY_LABELS } from '@/lib/scoring';
import { formatNumber } from '@/lib/format';

import { ModalShell } from './modal-shell';
import { cardSkin } from './wiki-card';

export interface OddsRow {
  tier: string;
  label: string;
  perCard: number;
}

export interface OddsTable {
  id: string;
  name: string;
  cardCount: number;
  note: string | null;
  rows: OddsRow[];
}

function pct(value: number): string {
  const precision = value < 0.1 && value > 0 ? 3 : value < 1 && value > 0 ? 2 : 1;
  return `${value.toFixed(precision)}%`;
}

const minutes = (ms: number) => ms / 60_000;

export function PackOddsModal({ tables }: { tables: OddsTable[] }) {
  const [open, setOpen] = useState(false);
  const ordered = [
    ...tables.filter((table) => table.id === STANDARD_BOOSTER_DEFINITION.id),
    ...tables.filter((table) => table.id !== STANDARD_BOOSTER_DEFINITION.id),
  ];
  const [selectedId, setSelectedId] = useState(ordered[0]?.id ?? '');
  const selected = ordered.find((table) => table.id === selectedId) ?? ordered[0];
  const validated = selected?.id === STANDARD_BOOSTER_DEFINITION.id;
  const ladder = [...RARITY_PAGEVIEW_THRESHOLDS].reverse();

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 text-sm text-ink-accent transition-opacity hover:opacity-80"
      >
        <CircleHelp className="h-4 w-4" aria-hidden />
        How does it work?
      </button>

      {open ? (
        <ModalShell
          title="How does it work?"
          onClose={() => setOpen(false)}
          wide
          inContent
          className="text-left"
        >
          <p className="text-sm leading-relaxed text-ink-muted">
            Every card is generated from a real Wikipedia article. Its{' '}
            <strong className="text-ink">rarity</strong> depends mostly on how popular the article
            is (see below).
          </p>

          <section aria-label="Rarity" className="space-y-2">
            <h3 className="text-sm font-bold text-ink">Rarity</h3>
            <p className="text-sm leading-relaxed text-ink-muted">
              Determined by the number of <strong className="text-ink">monthly views</strong> of the
              article on Wikipedia. The more an article is read, the rarer its card.
            </p>
            <ul className="grid grid-cols-2 gap-2">
              {ladder.map((entry, index) => {
                const next = ladder[index + 1];
                return (
                  <li
                    key={entry.rarity}
                    className="flex items-center gap-2 rounded-xl bg-[var(--well)] px-3 py-2.5 text-xs text-ink-muted"
                  >
                    <span
                      title={RARITY_LABELS[entry.rarity]}
                      className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold ${cardSkin(entry.rarity).pill}`}
                    >
                      {RARITY_CODES[entry.rarity]}
                    </span>
                    {entry.minPageviews === 0 && next
                      ? `< ${formatNumber(next.minPageviews)} views/month`
                      : `${formatNumber(entry.minPageviews)}+ views/month`}
                  </li>
                );
              })}
            </ul>
          </section>

          <section aria-label="Packs" className="space-y-2">
            <h3 className="text-sm font-bold text-ink">Packs</h3>
            <p className="text-sm leading-relaxed text-ink-muted">
              You hold up to <strong className="text-ink">{BOOSTER_CAP} packs</strong> at a time.
              Each Standard Booster holds{' '}
              <strong className="text-ink">{STANDARD_BOOSTER_CARD_COUNT} cards</strong>. A pack
              refills every{' '}
              <strong className="text-ink">
                {minutes(TIER_LIMITS.FREE.freePackCooldownMs)} minutes
              </strong>{' '}
              ({minutes(TIER_LIMITS.PRO.freePackCooldownMs)} with PRO).
            </p>
          </section>

          {selected ? (
            <section aria-label="Drop odds" className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-ink">Drop odds</h3>
                <label className="text-xs text-ink-muted">
                  <span className="sr-only">Pack</span>
                  <select
                    value={selected.id}
                    onChange={(event) => setSelectedId(event.target.value)}
                    className="rounded-lg border border-surface-border bg-surface-raised px-2 py-1 text-sm text-ink-body"
                  >
                    {ordered.map((table) => (
                      <option key={table.id} value={table.id}>
                        {table.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="text-xs text-slate-500">
                {validated
                  ? 'Base rarity roll per card before the Uncommon-or-better guarantee.'
                  : 'The chance of each rarity for a single card.'}{' '}
                {selected.cardCount} cards per pack.
                {selected.note ? ` ${selected.note}` : ''}
              </p>
              {validated ? null : (
                <p
                  role="note"
                  className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-200"
                >
                  These odds are provisional and may change before this pack is finalized.
                </p>
              )}
              <table className="w-full overflow-hidden rounded-xl text-sm">
                <thead>
                  <tr className="border-b border-surface-border text-left text-[11px] uppercase tracking-wider text-slate-500">
                    <th scope="col" className="bg-[var(--well)] py-2.5 pl-3 pr-4 font-medium">
                      Rarity
                    </th>
                    <th scope="col" className="bg-[var(--well)] py-2.5 pr-3 text-right font-medium">
                      Per card
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {selected.rows.map((row) => (
                    <tr
                      key={row.tier}
                      className="border-surface-border/40 border-b last:border-0 even:bg-[var(--well)]"
                    >
                      <th
                        scope="row"
                        className="py-2.5 pl-3 pr-4 text-left font-medium text-ink-secondary"
                      >
                        {row.label}
                      </th>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-ink">
                        {pct(row.perCard)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}

          <button type="button" onClick={() => setOpen(false)} className="btn-ghost w-full">
            Got it!
          </button>
        </ModalShell>
      ) : null}
    </>
  );
}
