'use client';
import { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { manageCollection, errorMessage, type CollectionStats } from '@/lib/api-client';
import { RARITY_LABELS, RARITY_TIERS } from '@/lib/scoring';
import { PALETTE } from '@/lib/tag-colors';
import { normalizeTag, stripTagHashes } from '@/lib/tags';
import { cn } from '@/lib/cn';
import { ModalShell } from './modal-shell';
import { ConfirmDialog } from './confirm-dialog';

const DEFAULT_COLOR = PALETTE[0]!;

export function CollectionOrganizer({
  stats,
  onChanged,
}: {
  stats?: CollectionStats;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState(DEFAULT_COLOR);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  function pick(tag?: { name: string; color: string }) {
    setSelected(tag?.name ?? '');
    setName(tag?.name ?? '');
    setColor(tag?.color ?? DEFAULT_COLOR);
    setError('');
  }

  async function act(action: string, target = name) {
    setBusy(true);
    setError('');
    try {
      await manageCollection({ scope: 'tag', action, name: target, nextName: name, color });
      if (action === 'delete') pick();
      else {
        // Saved without its # and extra spaces: show it the way it was kept.
        const saved = normalizeTag(name) ?? name;
        setSelected(saved);
        setName(saved);
      }
      onChanged();
      window.dispatchEvent(new Event('wikidecks:tags-changed'));
    } catch (e) {
      setError(errorMessage(e, 'Could not update the tag.'));
      if (action === 'delete') setOpen(true);
    } finally {
      setBusy(false);
      setConfirmDelete(null);
    }
  }

  const isNew = selected === '';
  const savedColor = stats?.tagOptions.find((t) => t.name === selected)?.color;
  const changed = name.trim() !== selected || color.toLowerCase() !== savedColor?.toLowerCase();
  const preview = stripTagHashes(name.trim()) || 'tag name';

  return (
    <section className="min-w-0 space-y-1 max-sm:w-full" aria-label="Collection statistics">
      <div className="flex items-center gap-x-3 max-sm:justify-between">
        <p className="text-sm text-ink-secondary max-sm:text-xs">
          {stats ? (
            <>
              {`${stats.total.toLocaleString('en-US')} ${stats.total === 1 ? 'copy' : 'copies'} · ${stats.totalUnique.toLocaleString('en-US')} unique · ${(stats.total - stats.totalUnique).toLocaleString('en-US')} extra`}
              <span className="max-sm:hidden">
                {stats.total - stats.totalUnique === 1 ? ' copy' : ' copies'}
              </span>
            </>
          ) : (
            'Your collection'
          )}
        </p>
        <button
          className="tap-area relative shrink-0 text-sm font-medium text-ink-accent hover:underline max-sm:text-xs"
          onClick={() => {
            pick();
            setOpen(true);
          }}
        >
          Manage tags
        </button>
      </div>
      {stats ? (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-muted max-sm:hidden">
          {/* Common to Legendary, the order used everywhere else. */}
          {RARITY_TIERS.filter((tier) => stats.rarityCounts[tier] !== undefined).map((tier) => (
            <span key={tier}>
              {RARITY_LABELS[tier]}: {stats.rarityCounts[tier]!.toLocaleString('en-US')}
            </span>
          ))}
        </div>
      ) : null}
      {open ? (
        <ModalShell title="Manage collection tags" onClose={() => setOpen(false)} wide>
          <div className="space-y-5">
            {error ? (
              <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                {error}
              </p>
            ) : null}

            {/* Existing tags: colored pills, click to edit. */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                Your tags
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => pick()}
                  aria-pressed={isNew}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset transition-colors',
                    isNew
                      ? 'bg-white/10 text-ink ring-slate-400'
                      : 'bg-surface-raised/60 text-ink-secondary ring-surface-border hover:text-ink',
                  )}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  New tag
                </button>
                {stats?.tagOptions.length ? (
                  stats.tagOptions.map((t) => {
                    const active = selected === t.name;
                    return (
                      <button
                        key={t.name}
                        type="button"
                        onClick={() => pick(t)}
                        aria-pressed={active}
                        style={
                          active
                            ? undefined
                            : {
                                color: t.color,
                                backgroundColor: t.color + '20',
                                borderColor: t.color + '70',
                              }
                        }
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
                          active ? 'border-slate-400 bg-white/10 text-ink' : 'hover:opacity-80',
                        )}
                      >
                        {stripTagHashes(t.name)}
                        <span className="font-mono tabular-nums opacity-70">{t.cardCount}</span>
                      </button>
                    );
                  })
                ) : (
                  <p className="text-xs text-ink-muted">No tags yet.</p>
                )}
              </div>
            </div>

            {/* Edit / create form. */}
            <div className="space-y-3 rounded-xl border border-surface-border bg-surface-sunken/60 p-4">
              <div className="flex items-center gap-3">
                <span
                  aria-hidden
                  className="inline-flex shrink-0 items-center rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset"
                  style={{ color, backgroundColor: color + '20', borderColor: color + '70' }}
                >
                  {preview}
                </span>
                <input
                  value={name}
                  maxLength={48}
                  placeholder="Tag name"
                  onChange={(e) => setName(e.target.value)}
                  aria-label="Tag name"
                  className="min-w-0 flex-1 rounded-lg border border-surface-border bg-surface-raised px-3 py-2 text-sm text-ink-body placeholder:text-ink-muted focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                  Color
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {PALETTE.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      onClick={() => setColor(swatch)}
                      aria-label={`Use color ${swatch}`}
                      aria-pressed={color === swatch}
                      className={cn(
                        'h-7 w-7 rounded-full ring-2 ring-offset-2 ring-offset-surface-sunken transition-transform hover:scale-110',
                        color === swatch ? 'ring-white' : 'ring-transparent',
                      )}
                      style={{ backgroundColor: swatch }}
                    >
                      {color === swatch ? (
                        <Check className="mx-auto h-3.5 w-3.5 text-slate-900" aria-hidden />
                      ) : null}
                    </button>
                  ))}
                  <label
                    className="relative flex h-7 w-7 cursor-pointer items-center justify-center overflow-hidden rounded-full ring-1 ring-inset ring-surface-border"
                    title="Custom color"
                  >
                    <span
                      aria-hidden
                      className="absolute inset-0 bg-[conic-gradient(red,yellow,lime,cyan,blue,magenta,red)]"
                    />
                    <input
                      type="color"
                      value={color}
                      onChange={(e) => setColor(e.target.value)}
                      aria-label="Custom tag color"
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    />
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                {isNew ? (
                  <button
                    className="btn-primary"
                    disabled={busy || !name.trim()}
                    onClick={() => void act('create')}
                  >
                    Create tag
                  </button>
                ) : (
                  <>
                    <button
                      className="btn-primary"
                      disabled={busy || !name.trim() || !changed}
                      // A new name goes with the color in one rename; a color alone recolors.
                      onClick={() =>
                        void act(name.trim() === selected ? 'color' : 'rename', selected)
                      }
                    >
                      {busy ? 'Saving…' : 'Save'}
                    </button>
                    <button
                      className="btn-ghost text-red-700 dark:text-red-300"
                      disabled={busy}
                      onClick={() => {
                        // One dialog at a time: the confirmation replaces the tag editor.
                        setOpen(false);
                        setConfirmDelete(selected);
                      }}
                    >
                      Delete tag
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </ModalShell>
      ) : null}
      {confirmDelete !== null ? (
        <ConfirmDialog
          title={`Delete “${stripTagHashes(confirmDelete)}”?`}
          confirmLabel={busy ? 'Deleting…' : 'Delete tag'}
          danger
          busy={busy}
          onConfirm={() => void act('delete', confirmDelete)}
          onCancel={() => setConfirmDelete(null)}
        >
          It will be removed from{' '}
          {(stats?.tagOptions.find((t) => t.name === confirmDelete)?.cardCount ?? 0).toLocaleString(
            'en-US',
          )}{' '}
          card copies.
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
