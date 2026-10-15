'use client';

/**
 * components/pack-odds-modal.tsx
 * ---------------------------------------------------------------------------
 * Drop-odds overlay for the packs page: per-card tables on demand instead of
 * a permanent wall of numbers in the middle of the screen.
 *
 * Per-card probabilities only - every column sums to 100% by construction.
 * All probabilities are computed server-side and passed in as plain data -
 * this component only toggles visibility. Tables cover every paid pack plus
 * the standard booster on its official rates.
 */

import { useState } from 'react';
import { CircleHelp, X } from 'lucide-react';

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
  return `${value.toFixed(value < 1 && value > 0 ? 2 : 1)}%`;
}

export function PackOddsModal({ tables }: { tables: OddsTable[] }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 text-sm text-emerald-300/90 transition-colors hover:text-emerald-200"
      >
        <CircleHelp className="h-4 w-4" aria-hidden />
        View pack odds
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setOpen(false)}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Drop odds"
            className="panel max-h-[85dvh] w-full max-w-2xl space-y-5 overflow-y-auto p-4 sm:p-6"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white">Pack odds</h2>
                <p className="mt-1 text-xs text-slate-400">
                  The chance of each rarity for a single card.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-surface-raised hover:text-slate-100"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>

            <p className="rounded-xl border border-surface-border bg-surface-sunken p-3 text-sm leading-relaxed text-slate-300">
              These are the base odds for each card before any guaranteed rarity is applied.
              Standard boosters include at least one Rare or higher. Results are set when you open
              the pack.
            </p>

            {tables.map((table) => (
              <section key={table.id} aria-label={`${table.name} odds`}>
                <h3 className="flex flex-wrap items-baseline gap-2 text-sm font-semibold text-white">
                  {table.name}
                  <span className="font-normal text-slate-500">
                    {table.cardCount} cards per pack
                  </span>
                </h3>
                {table.note ? <p className="mt-0.5 text-xs text-slate-500">{table.note}</p> : null}
                <table className="mt-2 w-full overflow-hidden rounded-xl text-sm">
                  <thead>
                    <tr className="border-b border-surface-border text-left text-[11px] uppercase tracking-wider text-slate-500">
                      <th scope="col" className="bg-white/[.03] py-2.5 pl-3 pr-4 font-medium">
                        Rarity
                      </th>
                      <th scope="col" className="bg-white/[.03] py-2.5 pr-3 text-right font-medium">
                        Per card
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.map((row) => (
                      <tr
                        key={row.tier}
                        className="border-b border-surface-border/40 last:border-0 even:bg-white/[.02]"
                      >
                        <th
                          scope="row"
                          className="py-2.5 pl-3 pr-4 text-left font-medium text-slate-300"
                        >
                          {row.label}
                        </th>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-white">
                          {pct(row.perCard)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}
