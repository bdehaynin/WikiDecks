'use client';
import { useState } from 'react';
import { manageCollection, errorMessage, type CollectionStats } from '@/lib/api-client';
import { RARITY_LABELS, type RarityTier } from '@/lib/scoring';
import { ModalShell } from './modal-shell';

export function CollectionOrganizer({
  stats,
  onChanged,
}: {
  stats?: CollectionStats;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState('#60a5fa');
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function act(action: string, target = name) {
    if (action === 'delete') {
      const count = stats?.tagOptions.find((t) => t.name === target)?.cardCount ?? 0;
      if (!window.confirm(`Delete “${target}”? It will be removed from ${count} card copies.`))
        return;
    }
    setBusy(true);
    setError('');
    try {
      await manageCollection({ scope: 'tag', action, name: target, nextName: name, color });
      setName('');
      setSelected('');
      onChanged();
      window.dispatchEvent(new Event('wikidecks:tags-changed'));
    } catch (e) {
      setError(errorMessage(e, 'Could not update the tag.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel space-y-3 p-4" aria-label="Collection statistics">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-300">
          {stats
            ? `${stats.total.toLocaleString()} copies · ${stats.totalUnique.toLocaleString()} unique · ${(stats.total - stats.totalUnique).toLocaleString()} extra copies`
            : 'Your collection'}
        </p>
        <button className="btn-ghost" onClick={() => setOpen(true)}>
          Manage tags
        </button>
      </div>
      {stats ? (
        <div className="flex flex-wrap gap-3 text-xs text-slate-400">
          {Object.entries(stats.rarityCounts).map(([rarity, count]) => (
            <span key={rarity}>
              {RARITY_LABELS[rarity as RarityTier] ?? rarity}: {count.toLocaleString()}
            </span>
          ))}
        </div>
      ) : null}
      {open ? (
        <ModalShell title="Manage collection tags" onClose={() => setOpen(false)}>
          <div className="space-y-4">
            {error ? (
              <p role="alert" className="text-sm text-red-300">
                {error}
              </p>
            ) : null}
            <label className="block text-sm text-slate-300">
              Existing tag
              <select
                value={selected}
                onChange={(e) => {
                  setSelected(e.target.value);
                  setName(e.target.value);
                  setColor(
                    stats?.tagOptions.find((t) => t.name === e.target.value)?.color ?? '#60a5fa',
                  );
                }}
                className="mt-1 w-full rounded-lg bg-surface-sunken p-3"
              >
                <option value="">New tag</option>
                {stats?.tagOptions.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name} ({t.cardCount} copies)
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm text-slate-300">
              Tag name
              <input
                value={name}
                maxLength={48}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-lg bg-surface-sunken p-3"
              />
            </label>
            <label className="flex items-center gap-3 text-sm text-slate-300">
              Tag color
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
            </label>
            <div className="flex flex-wrap gap-2">
              {selected ? (
                <>
                  <button
                    className="btn-primary"
                    disabled={busy || !name.trim()}
                    onClick={() => void act('rename', selected)}
                  >
                    Rename tag
                  </button>
                  <button
                    className="btn-ghost"
                    disabled={busy}
                    onClick={() => void act('color', selected)}
                  >
                    Save color
                  </button>
                  <button
                    className="btn-ghost text-red-300"
                    disabled={busy}
                    onClick={() => void act('delete', selected)}
                  >
                    Delete tag
                  </button>
                </>
              ) : (
                <button
                  className="btn-primary"
                  disabled={busy || !name.trim()}
                  onClick={() => void act('create')}
                >
                  Create tag
                </button>
              )}
            </div>
          </div>
        </ModalShell>
      ) : null}
    </section>
  );
}
