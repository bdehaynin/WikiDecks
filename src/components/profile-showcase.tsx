'use client';

/**
 * components/profile-showcase.tsx
 * ---------------------------------------------------------------------------
 * The customizable card showcase: a themed frame of unlockable slots.
 *
 * `ProfileShowcaseComponent` renders the frame (active theme background,
 * user-selected cards, locked slots with the unlock
 * action) on self and public profiles alike - only the owner sees the edit
 * buttons. `ProfileShowcaseEditModal` is the background theme picker (a
 * locked theme is bought on save). Coins and persistence stay with
 * the caller (`ProfileView`); these components only collect intent.
 */

import { useState } from 'react';
import { Palette, Plus, X } from 'lucide-react';

import type { ProfileShowcaseView } from '@/lib/api-client';
import {
  SHOWCASE_THEMES,
  defaultShowcaseTheme,
  showcaseThemeById,
  type ShowcaseTheme,
} from '@/lib/showcase';
import { formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { ModalShell } from './modal-shell';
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
  onEdit,
}: {
  showcase: ProfileShowcaseView;
  isSelf: boolean;
  onPickSlot?: (slot: number) => void;
  onRemoveSlot?: (slot: number) => void;
  onRename?: (index: number, name: string) => Promise<boolean>;
  /** Opens the background themes; no button without it (see `SHOWCASE_THEMES_OPEN`). */
  onEdit?: () => void;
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
  const cardAt = (slot: number) => showcase.cards.find((c, i) => (c.slotIndex ?? i) === slot);
  // Visitors see the cards, not the owner's empty places.
  const shownGalleries = isSelf
    ? galleries
    : galleries.filter((gallery) =>
        [0, 1, 2, 3].some((offset) => cardAt(gallery.index * 4 + offset)),
      );
  return (
    <section className="panel overflow-hidden p-0" aria-label="Card showcase">
      <div
        className={cn('space-y-5 bg-slate-700 bg-gradient-to-br p-4', theme.frameClass)}
        style={showcaseFrameStyle(theme)}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold text-white">Card showcase</h3>
          {isSelf && onEdit ? (
            <button type="button" className="btn-ghost" onClick={onEdit}>
              <Palette className="h-4 w-4" aria-hidden />
              Edit showcase
            </button>
          ) : null}
        </div>
        {shownGalleries.map((gallery) => (
          <div key={gallery.index} className="space-y-3">
            <div className="flex items-center gap-2">
              {editing === gallery.index ? (
                <form
                  className="flex min-w-0 flex-wrap gap-2"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    if (!onRename || saving) return;
                    setSaving(true);
                    try {
                      if (await onRename(gallery.index, name)) setEditing(null);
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
                    className="min-w-0 rounded-lg bg-surface-sunken px-3 py-2 text-sm text-ink"
                  />
                  <button className="btn-primary" disabled={saving || !name.trim()}>
                    Save name
                  </button>
                  <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <>
                  <h4 className="min-w-0 font-medium text-white [overflow-wrap:anywhere]">
                    {gallery.name}
                  </h4>
                  {isSelf && onRename ? (
                    <button
                      className="btn-ghost shrink-0"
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
            <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {Array.from(
                { length: Math.min(4, showcase.slots - gallery.index * 4) },
                (_, offset) => {
                  const index = gallery.index * 4 + offset;
                  const card = cardAt(index);
                  if (!card && !isSelf) return null;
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
                      ) : (
                        <button
                          className="group flex aspect-[5/7] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-white/25 bg-gradient-to-b from-white/10 to-black/20 p-3 text-slate-100 transition hover:border-emerald-300 hover:from-emerald-300/15 hover:text-emerald-200"
                          onClick={() => onPickSlot?.(index)}
                          aria-label={`Choose card for showcase slot ${index + 1}`}
                        >
                          <span className="grid h-11 w-11 place-items-center rounded-full bg-white/15 ring-1 ring-white/25 transition group-hover:scale-110">
                            <Plus className="h-5 w-5" aria-hidden />
                          </span>
                          <span className="text-sm font-semibold">Choose a card</span>
                          <span className="text-[11px] leading-tight text-slate-300">
                            Show off a favorite pull
                          </span>
                        </button>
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

/** Pick the frame's background. A locked theme shows its price and is bought on save. */
export function ProfileShowcaseEditModal({
  showcase,
  onSave,
  isSaving,
  onClose,
}: {
  showcase: ProfileShowcaseView;
  onSave: (themeId: string) => void;
  isSaving: boolean;
  onClose: () => void;
}) {
  const [themeId, setThemeId] = useState(showcase.theme);
  const theme = showcaseThemeById(themeId) ?? defaultShowcaseTheme();
  const cost = showcase.ownedThemes.includes(theme.id) ? 0 : theme.priceCoins;

  return (
    <ModalShell title="Edit showcase" onClose={onClose} wide>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label="Background theme">
        {SHOWCASE_THEMES.map((entry) => {
          const active = entry.id === theme.id;
          return (
            <li key={entry.id}>
              <button
                type="button"
                onClick={() => setThemeId(entry.id)}
                aria-pressed={active}
                className={cn(
                  'block w-full overflow-hidden rounded-xl text-left ring-inset transition-colors',
                  active
                    ? 'ring-2 ring-emerald-500'
                    : 'ring-1 ring-surface-border hover:ring-ink-muted',
                )}
              >
                <span
                  aria-hidden
                  className={cn('block h-12 w-full bg-gradient-to-br', entry.swatchClass)}
                />
                <span className="block px-2.5 py-1.5">
                  <span className="block truncate text-xs font-semibold text-ink-body">
                    {entry.name}
                  </span>
                  <span className="block text-[11px] text-ink-muted">
                    {showcase.ownedThemes.includes(entry.id)
                      ? 'Unlocked'
                      : formatWikicoins(entry.priceCoins)}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-ghost">
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onSave(theme.id)}
          disabled={isSaving || theme.id === showcase.theme}
          className="btn-primary"
        >
          {isSaving ? 'Saving…' : cost > 0 ? `Buy for ${formatWikicoins(cost)}` : 'Save'}
        </button>
      </div>
    </ModalShell>
  );
}
