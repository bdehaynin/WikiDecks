'use client';

/**
 * components/pack-odds-modal.tsx
 * ---------------------------------------------------------------------------
 * Drop-odds overlay for the packs page: per-pack tables on demand instead of
 * a permanent wall of numbers in the middle of the screen.
 *
 * All probabilities are computed server-side and passed in as plain data —
 * this component only toggles visibility. Tables cover every paid pack plus
 * the free booster on its official rates.
 */

import { useState } from 'react';
import { CircleHelp, X } from 'lucide-react';

export interface OddsRow {
  tier: string;
  label: string;
  perCard: number;
  perPack: number;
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
        How it works? · Drop odds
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
            className="panel max-h-[85vh] w-full max-w-2xl space-y-5 overflow-y-auto p-5"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Drop odds</h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-surface-raised hover:text-slate-100"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-slate-400">
              Every pull is minted on the server from these per-card probabilities, so a result
              cannot be re-rolled. “Per pack” is the chance of pulling at least one of the tier
              across the whole pack.
            </p>

            {tables.map((table) => (
              <section key={table.id} aria-label={`${table.name} odds`}>
                <h3 className="text-sm font-semibold text-white">
                  {table.name}{' '}
                  <span className="font-normal text-slate-500">· {table.cardCount} cards</span>
                </h3>
                {table.note ? <p className="mt-0.5 text-xs text-slate-500">{table.note}</p> : null}
                <table className="mt-2 w-full text-sm">
                  <thead>
                    <tr className="border-b border-surface-border text-left text-[11px] uppercase tracking-wider text-slate-500">
                      <th scope="col" className="py-1.5 pr-4 font-medium">
                        Rarity
                      </th>
                      <th scope="col" className="py-1.5 pr-4 text-right font-medium">
                        Per card
                      </th>
                      <th scope="col" className="py-1.5 text-right font-medium">
                        Per pack
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.map((row) => (
                      <tr
                        key={row.tier}
                        className="border-b border-surface-border/40 last:border-0"
                      >
                        <th
                          scope="row"
                          className="py-1.5 pr-4 text-left font-medium text-slate-300"
                        >
                          {row.label}
                        </th>
                        <td className="py-1.5 pr-4 text-right font-mono tabular-nums text-slate-400">
                          {pct(row.perCard)}
                        </td>
                        <td className="py-1.5 text-right font-mono tabular-nums text-white">
                          {pct(row.perPack)}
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
