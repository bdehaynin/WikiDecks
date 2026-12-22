'use client';

/**
 * components/profile-showcase.tsx
 * ---------------------------------------------------------------------------
 * The customizable card showcase: a themed frame of unlockable slots.
 *
 * `ProfileShowcaseComponent` renders the frame (active theme background,
 * user-selected cards, locked slots with the unlock
 * action) on self and public profiles alike - only the owner sees the edit
 * and unlock buttons. `ProfileShowcaseEditModal` collects the curation: a
 * slot picker over the player's copies plus the theme picker (locked
 * affordable themes are bought on save). Coins and persistence stay with
 * the caller (`ProfileView`); these components only collect intent.
 */

import { useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';

import type { ProfileShowcaseView } from '@/lib/api-client';
import {
  SHOWCASE_THEMES,
  defaultShowcaseTheme,
  showcaseThemeById,
  type ShowcaseTheme,
} from '@/lib/showcase';
import { formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { useDialogControls } from './use-dialog-controls';
import { WikiCard } from './wiki-card';
import { RARITY_SLUGS, type RarityTier } from '@/lib/scoring';

/** Background for the frame: custom asset wins, gradient otherwise. */
export function showcaseFrameStyle(theme: ShowcaseTheme): React.CSSProperties {
  if (theme.assetUrl) {
    return { backgroundImage: `url("${theme.assetUrl}")`, backgroundSize: 'cover' };
  }
  return {};
}

export function ProfileShowcaseComponent({
  showcase,
  isSelf,
  onPickSlot,
  onRemoveSlot,
  onRename,
}: {
  showcase: ProfileShowcaseView;
  isSelf: boolean;
  onPickSlot?: (slot: number) => void;
  onRemoveSlot?: (slot: number) => void;
  onRename?: (index: number, name: string) => Promise<void>;
}) {
  const theme = showcaseThemeById(showcase.theme) ?? defaultShowcaseTheme();
  const [editing, setEditing] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const galleries =
    showcase.galleries ??
    Array.from({ length: Math.ceil(showcase.slots / 4) }, (_, index) => ({
      index,
      name: `Gallery ${index + 1}`,
    }));
  return (
    <section className="panel overflow-hidden p-0" aria-label="Card showcase">
      <div
        className={cn('space-y-5 bg-zinc-950 bg-gradient-to-br p-4', theme.frameClass)}
        style={showcaseFrameStyle(theme)}
      >
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-semibold text-white">Card showcase</h3>
        </div>
        <p className="w-fit max-w-full rounded-lg bg-surface-raised/90 px-3 py-2 text-xs text-ink-body ring-1 ring-inset ring-surface-border">
          Stats and printing are saved when a card is pinned. One four-card gallery per 5,000
          collected cards, up to ten galleries.
        </p>
        {galleries.map((gallery) => (
          <div key={gallery.index} className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {editing === gallery.index ? (
                <form
                  className="flex gap-2"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    if (!onRename || saving) return;
                    setSaving(true);
                    try {
                      await onRename(gallery.index, name);
                      setEditing(null);
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  <input
                    aria-label="Gallery name"
                    maxLength={40}
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="rounded-lg bg-surface-sunken px-3 py-2 text-sm text-ink"
                  />
                  <button className="btn-primary" disabled={saving}>
                    Save name
                  </button>
                  <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <>
                  <h4 className="font-medium text-white">{gallery.name}</h4>
                  {isSelf && onRename ? (
                    <button
                      className="btn-ghost"
                      onClick={() => {
                        setName(gallery.name);
                        setEditing(gallery.index);
                      }}
                    >
                      Rename
                    </button>
                  ) : null}
                </>
              )}
            </div>
            <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {Array.from(
                { length: Math.min(4, showcase.slots - gallery.index * 4) },
                (_, offset) => {
                  const index = gallery.index * 4 + offset;
                  const card = showcase.cards.find((c, i) => (c.slotIndex ?? i) === index);
                  return (
                    <li key={index} className="relative min-w-0">
                      {card ? (
                        <>
                          <WikiCard
                            card={{
                              ...card,
                              rarity: card.rarity as RarityTier,
                              raritySlug: RARITY_SLUGS[card.rarity as RarityTier],
                              categories: [],
                              isFavorite: false,
                              acquiredAt: null,
                              degraded: [],
                            }}
                            action={null}
                            onSelect={isSelf && onPickSlot ? () => onPickSlot(index) : undefined}
                            selectLabel={`Change showcase slot ${index + 1}`}
                          />
                          {isSelf && onRemoveSlot ? (
                            <button
                              className="absolute right-2 top-2 z-30 rounded-full bg-black/80 p-2 text-white"
                              aria-label={`Remove showcase slot ${index + 1}`}
                              onClick={() => onRemoveSlot(index)}
                            >
                              <X className="h-4 w-4" />
                            </button>
                          ) : null}
                        </>
                      ) : isSelf ? (
                        <button
                          className="flex aspect-[5/7] w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/20 bg-black/20 text-slate-400 hover:border-emerald-400 hover:text-emerald-300"
                          onClick={() => onPickSlot?.(index)}
                          aria-label={`Choose card for showcase slot ${index + 1}`}
                        >
                          <Plus className="h-6 w-6" />
                          <span>Choose a card</span>
                        </button>
                      ) : (
                        <div className="flex aspect-[5/7] items-center justify-center rounded-2xl border border-dashed border-white/20 text-sm text-slate-400">
                          Empty slot
                        </div>
                      )}
                    </li>
                  );
                },
              )}
            </ul>
          </div>
        ))}
        {!showcase.cards.length && !isSelf ? (
          <p className="w-fit rounded-lg bg-surface-raised/90 px-3 py-2 text-sm text-ink-body ring-1 ring-inset ring-surface-border">
            No featured cards yet.
          </p>
        ) : null}
        {isSelf && galleries.length < 10 ? (
          <p className="w-fit rounded-lg bg-surface-raised/90 px-3 py-2 text-xs text-ink-body ring-1 ring-inset ring-surface-border">
            Next gallery unlocks at {(galleries.length * 5000 + 1).toLocaleString('en-US')} cards.
          </p>
        ) : null}
      </div>
    </section>
  );
}

/**
 * Curate the frame: pick copies into slots, then skin the background.
 * Cards are chosen through the shared slot picker. Locked themes show their price and are bought on save.
 */
export function ProfileShowcaseEditModal({
  showcase,
  onSave,
  isSaving,
  onClose,
}: {
  showcase: ProfileShowcaseView;
  onSave: (cardIds: string[], themeId: string) => void;
  isSaving: boolean;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useDialogControls(panel, onClose);
  const [themeId, setThemeId] = useState(showcase.theme);
  const picks = Array.from({ length: showcase.slots }, () => '');
  showcase.cards.forEach((card, index) => {
    picks[card.slotIndex ?? index] = card.userCardId;
  });
  const theme = showcaseThemeById(themeId) ?? defaultShowcaseTheme();
  const themeCost = showcase.ownedThemes.includes(theme.id) ? 0 : theme.priceCoins;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
      ref={panel}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Edit showcase"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-zinc-950 ring-1 ring-white/10 sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 pb-1 pt-4">
          <h2 className="text-base font-bold text-ink">Edit showcase</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-ink"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3">
          {/* ------------------------------------------------ Themes */}
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Background theme
            </p>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {SHOWCASE_THEMES.map((entry) => {
                const locked = !showcase.ownedThemes.includes(entry.id);
                const active = entry.id === themeId;
                return (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => setThemeId(entry.id)}
                      aria-pressed={active}
                      className={cn(
                        'block w-full overflow-hidden rounded-xl text-left ring-1 transition-transform hover:scale-[1.02]',
                        active ? 'ring-2 ring-emerald-400' : 'ring-white/10 hover:ring-white/25',
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn('block h-12 w-full bg-gradient-to-br', entry.swatchClass)}
                      />
                      <span className="block bg-surface-sunken px-2.5 py-1.5">
                        <span className="block truncate text-xs font-semibold text-ink-body">
                          {entry.name}
                        </span>
                        <span className="block text-[11px] text-ink-muted">
                          {locked ? formatWikicoins(entry.priceCoins) : 'Unlocked'}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-white/10 p-3">
          <span className="text-xs text-ink-muted">
            {themeCost > 0
              ? `“${theme.name}” unlocks on save (${formatWikicoins(themeCost)}).`
              : ' '}
          </span>
          <span className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2.5 text-sm font-semibold text-ink-body ring-1 ring-inset ring-white/15 transition-colors hover:bg-white/5"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onSave(picks, themeId)}
              disabled={isSaving}
              className="rounded-xl bg-emerald-400 px-6 py-2.5 text-sm font-bold text-emerald-950 transition-transform hover:scale-[1.02] disabled:opacity-50"
            >
              {isSaving ? 'Saving…' : 'Save'}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}
