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

import { useState } from 'react';
import { Lock, Plus, Trophy, X } from 'lucide-react';

import type { ProfileShowcaseView } from '@/lib/api-client';
import {
  SHOWCASE_SLOT_COST,
  SHOWCASE_THEMES,
  defaultShowcaseTheme,
  showcaseThemeById,
  type ShowcaseTheme,
} from '@/lib/showcase';
import { formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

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
  isUnlocking,
  onEdit,
  onUnlock,
  onPickSlot,
}: {
  showcase: ProfileShowcaseView;
  isSelf: boolean;
  isUnlocking: boolean;
  onEdit: () => void;
  onUnlock: () => void;
  onPickSlot?: (slot: number) => void;
}) {
  const theme = showcaseThemeById(showcase.theme) ?? defaultShowcaseTheme();
  const filled = showcase.cards.slice(0, showcase.slots);
  const slots = Array.from({ length: showcase.slots }, (_, index) =>
    filled.find((card, cardIndex) => (card.slotIndex ?? cardIndex) === index),
  );
  const lockedCount = Math.max(0, showcase.maxSlots - showcase.slots);

  return (
    <section className="panel overflow-hidden p-0" aria-label="Card showcase">
      <div
        className={cn('bg-gradient-to-br p-4', theme.frameClass)}
        style={showcaseFrameStyle(theme)}
      >
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
            <Trophy className="h-4 w-4 text-amber-400" aria-hidden />
            Card showcase
          </h3>
          <span className="ml-auto flex items-center gap-2">
            <span className="font-mono text-[11px] tabular-nums text-slate-400">
              {filled.length}/{showcase.slots} featured
            </span>
            {isSelf ? (
              <button
                type="button"
                onClick={onEdit}
                className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white ring-1 ring-inset ring-white/15 transition-colors hover:bg-white/20"
              >
                Appearance
              </button>
            ) : null}
          </span>
        </div>

        {filled.length === 0 && !isSelf ? (
          <p className="py-6 text-center text-sm text-slate-400">No featured cards yet.</p>
        ) : (
          <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {slots.map((card, index) => (
              <li key={index} className="min-w-0">
                {card ? (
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
                ) : isSelf ? (
                  <button
                    type="button"
                    className="flex aspect-[5/7] w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/20 bg-black/20 p-3 text-slate-400 transition hover:border-emerald-400 hover:text-emerald-300"
                    onClick={() => (onPickSlot ? onPickSlot(index) : onEdit())}
                    aria-label={`Choose card for showcase slot ${index + 1}`}
                  >
                    <Plus className="h-6 w-6" aria-hidden />
                    <span className="text-sm">Choose a card</span>
                  </button>
                ) : (
                  <div className="flex aspect-[5/7] items-center justify-center rounded-2xl border border-dashed border-white/10 text-sm text-slate-500">
                    Empty slot
                  </div>
                )}
              </li>
            ))}
            {Array.from({ length: lockedCount }, (_, i) => (
              <li
                key={`locked-${i}`}
                className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl bg-black/30 px-3 py-6 text-center ring-1 ring-white/5"
              >
                <Lock className="h-4 w-4 text-slate-600" aria-hidden />
                {isSelf ? (
                  <button
                    type="button"
                    onClick={onUnlock}
                    disabled={isUnlocking}
                    className="text-xs font-semibold text-amber-300 transition-colors hover:text-amber-200 disabled:opacity-50"
                  >
                    {isUnlocking
                      ? 'Unlocking…'
                      : `+ Unlock Slot (${formatWikicoins(SHOWCASE_SLOT_COST)})`}
                  </button>
                ) : (
                  <span className="text-xs text-slate-600">Locked slot</span>
                )}
              </li>
            ))}
          </ul>
        )}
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
      role="dialog"
      aria-modal="true"
      aria-label="Edit showcase"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-zinc-950 ring-1 ring-white/10 sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 pb-1 pt-4">
          <h2 className="text-base font-bold text-white">Edit showcase</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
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
                        <span className="block truncate text-xs font-semibold text-slate-100">
                          {entry.name}
                        </span>
                        <span className="block text-[11px] text-slate-500">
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
          <span className="text-xs text-slate-500">
            {themeCost > 0
              ? `“${theme.name}” unlocks on save (${formatWikicoins(themeCost)}).`
              : ' '}
          </span>
          <span className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-200 ring-1 ring-inset ring-white/15 transition-colors hover:bg-white/5"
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
