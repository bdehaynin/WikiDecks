'use client';

/**
 * components/profile-showcase.tsx
 * ---------------------------------------------------------------------------
 * The customizable card showcase: a themed frame of galleries.
 *
 * `ProfileShowcaseComponent` renders the frame (active theme background and
 * its galleries, see `ShowcaseGallery`) on self and public profiles alike -
 * only the owner sees the edit buttons. `ProfileShowcaseEditModal` is the background theme picker (a
 * locked theme is bought on save). Coins and persistence stay with
 * the caller (`ProfileView`); these components only collect intent.
 */

import { useState } from 'react';
import { Palette } from 'lucide-react';

import type { ProfileShowcaseView } from '@/lib/api-client';
import {
  SHOWCASE_THEMES,
  defaultShowcaseTheme,
  showcaseThemeById,
  type ShowcaseTheme,
} from '@/lib/showcase';
import { GALLERY_MAX_CARDS, showcasePlace } from '@/lib/showcase-layouts';
import { formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { ModalShell } from './modal-shell';
import { ShowcaseGallery, type GalleryDraft } from './showcase-gallery';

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
  onSaveGallery,
  onEdit,
}: {
  showcase: ProfileShowcaseView;
  isSelf: boolean;
  /** Saves one gallery's name, layout and cards; false when it could not. */
  onSaveGallery?: (draft: GalleryDraft) => Promise<boolean>;
  /** Opens the background themes; no button without it (see `SHOWCASE_THEMES_OPEN`). */
  onEdit?: () => void;
}) {
  const theme = showcaseThemeById(showcase.theme) ?? defaultShowcaseTheme();
  const galleries =
    showcase.galleries ??
    Array.from({ length: Math.ceil(showcase.slots / 4) }, (_, index) => ({
      index,
      name: `Gallery ${index + 1}`,
    }));
  const byPlace = new Map(showcase.cards.map((card, i) => [card.slotIndex ?? i, card]));
  const cardsOf = (index: number) =>
    Array.from(
      { length: GALLERY_MAX_CARDS },
      (_, place) => byPlace.get(showcasePlace(index, place)) ?? null,
    );
  // Visitors see the cards, not the owner's empty galleries.
  const shownGalleries = isSelf
    ? galleries
    : galleries.filter((gallery) => cardsOf(gallery.index).some(Boolean));
  return (
    <section className="panel overflow-hidden p-0" aria-label="Card showcase">
      <div
        className={cn('space-y-6 bg-slate-700 bg-gradient-to-br p-4', theme.frameClass)}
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
          <ShowcaseGallery
            key={gallery.index}
            gallery={gallery}
            cards={cardsOf(gallery.index)}
            isSelf={isSelf}
            onSave={onSaveGallery}
          />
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
