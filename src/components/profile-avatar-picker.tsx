'use client';

/**
 * components/profile-avatar-picker.tsx
 * ---------------------------------------------------------------------------
 * Card-photo selection and focal-point framing.
 *
 * Two views, one overlay shell: the picker grids every *unique* article the
 * player owns (deduplicated copies, live search) and the crop view frames
 * the chosen artwork inside the same circular viewport the rest of the app
 * renders - two sliders drive CSS `object-position: X% Y%` in real time.
 * Data fetching and saving stay with the caller (`ProfileView`); these
 * modals only collect the choice.
 */

import { useMemo, useState } from 'react';
import { Loader2, Search } from 'lucide-react';

import { avatarObjectPosition, type AvatarCardView } from '@/lib/avatar';
import type { RarityTier } from '@/lib/scoring';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';

import { RarityBadge } from './rarity-badge';
import { ModalShell } from './modal-shell';

/** One unique owned article, as the picker grids it. */
export interface AvatarPickerCard {
  cardId: string;
  displayTitle: string;
  snippet: string;
  imageUrl: string | null;
  rarity: RarityTier;
  atk: number;
  def: number;
}

/**
 * Grid every unique owned card with live search. Clicking a tile hands the
 * article to the framing view; the footer clears the current photo.
 */
export function ProfileAvatarPickerModal({
  cards,
  isLoading,
  hasCurrentPhoto,
  onPick,
  onRemove,
  isRemoving,
  onClose,
}: {
  cards: AvatarPickerCard[];
  isLoading: boolean;
  hasCurrentPhoto: boolean;
  onPick: (card: AvatarPickerCard) => void;
  onRemove: () => void;
  isRemoving: boolean;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return cards;
    return cards.filter(
      (card) =>
        card.displayTitle.toLowerCase().includes(q) || card.snippet.toLowerCase().includes(q),
    );
  }, [cards, query]);

  return (
    <ModalShell title="Profile photo" onClose={onClose} wide sheet>
      <p className="px-4 text-sm font-medium text-emerald-400">Adjust the current photo framing</p>
      <div className="px-4 pt-3">
        <label htmlFor="avatar-card-search" className="sr-only">
          Search for a card
        </label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden
          />
          <input
            id="avatar-card-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search for a card..."
            className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2.5 pl-9 pr-3 text-sm text-ink-body placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
        </div>
      </div>

      <div className="min-h-48 flex-1 overflow-y-auto px-4 py-3">
        {isLoading ? (
          <div className="flex h-48 items-center justify-center" aria-busy="true">
            <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
            <span className="sr-only">Loading collection</span>
          </div>
        ) : filtered.length === 0 ? (
          <p className="px-2 py-10 text-center text-sm text-slate-500">
            {cards.length === 0
              ? 'No cards yet - open a booster to pick a photo.'
              : 'No cards match that search.'}
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-3">
            {filtered.map((card) => (
              <li key={card.cardId}>
                <button
                  type="button"
                  onClick={() => onPick(card)}
                  className="group block w-full overflow-hidden rounded-xl bg-gradient-to-b from-amber-200/20 to-amber-500/20 text-left ring-1 ring-white/10 transition-transform hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  <span className="relative block aspect-[4/3] w-full overflow-hidden bg-surface-sunken">
                    <span className="absolute left-2 top-2 z-10">
                      <RarityBadge rarity={card.rarity} className="!px-2 !py-px !text-[10px]" />
                    </span>
                    {card.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- Wikipedia/Commons artwork URL
                      <img
                        src={card.imageUrl}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover object-center transition-transform group-hover:scale-105"
                      />
                    ) : (
                      <span
                        aria-hidden
                        className="flex h-full w-full items-center justify-center text-2xl font-bold uppercase text-slate-600"
                      >
                        {card.displayTitle.charAt(0)}
                      </span>
                    )}
                  </span>
                  <span className="block px-3 pb-1 pt-2 text-center text-sm font-semibold leading-tight text-ink-body">
                    {card.displayTitle}
                  </span>
                  {card.snippet ? (
                    <span className="block truncate px-3 text-center text-[11px] text-ink-muted">
                      {card.snippet}
                    </span>
                  ) : null}
                  <span className="flex items-center justify-center gap-3 px-3 pb-2.5 pt-1 font-mono text-xs tabular-nums">
                    <span className="text-red-400">⚔ {formatNumber(card.atk)}</span>
                    <span className="text-blue-400">🛡 {formatNumber(card.def)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {hasCurrentPhoto ? (
        <div className="border-t border-white/10 p-3 text-center">
          <button
            type="button"
            onClick={onRemove}
            disabled={isRemoving}
            className="text-sm font-medium text-red-400 transition-colors hover:text-red-300 disabled:opacity-50"
          >
            {isRemoving ? 'Removing...' : 'Remove photo'}
          </button>
        </div>
      ) : null}
    </ModalShell>
  );
}

function FocalSlider({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (next: number) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-sm">
        <label htmlFor={id} className="text-ink-secondary">
          {label}
        </label>
        <span className="font-mono tabular-nums text-ink-muted">{value}%</span>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        step={1}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        aria-valuetext={`${value}%`}
        className="w-full accent-emerald-400"
      />
    </div>
  );
}

/**
 * Frame the chosen artwork: the circular viewport previews exactly what the
 * navbar, leaderboards and profile will render (`object-position: X% Y%`),
 * updated live as the sliders move.
 */
export function ProfileAvatarCropModal({
  card,
  current,
  focalX,
  focalY,
  onFocalX,
  onFocalY,
  isSaving,
  onBack,
  onSave,
  onClose,
}: {
  card: AvatarPickerCard;
  /** The saved photo, if any - used only to label a re-frame (never rendered). */
  current: AvatarCardView | null;
  focalX: number;
  focalY: number;
  onFocalX: (next: number) => void;
  onFocalY: (next: number) => void;
  isSaving: boolean;
  onBack: () => void;
  onSave: () => void;
  onClose: () => void;
}) {
  return (
    <ModalShell title="Adjust framing" onClose={onClose} wide sheet>
      <div className="space-y-5 overflow-y-auto px-4 py-3">
        <p className="text-sm text-ink-muted">
          {current && current.cardId === card.cardId
            ? `Re-center "${card.displayTitle}" in the circle.`
            : `Move the focal point to center the subject in the circle.`}
        </p>

        <div className="flex justify-center">
          {card.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- Wikipedia/Commons artwork URL
            <img
              src={card.imageUrl}
              alt={`Framing of ${card.displayTitle}`}
              width={192}
              height={192}
              style={{ objectPosition: avatarObjectPosition(focalX, focalY) }}
              className="h-48 w-48 rounded-full object-cover ring-2 ring-white/20"
            />
          ) : (
            <span
              aria-hidden
              className="flex h-48 w-48 items-center justify-center rounded-full bg-blue-600/30 text-5xl font-bold uppercase text-blue-200 ring-2 ring-blue-500/40"
            >
              {card.displayTitle.charAt(0)}
            </span>
          )}
        </div>

        <div className="space-y-4">
          <FocalSlider id="avatar-focal-x" label="Horizontal" value={focalX} onChange={onFocalX} />
          <FocalSlider id="avatar-focal-y" label="Vertical" value={focalY} onChange={onFocalY} />
        </div>

        <div className="flex items-center justify-between gap-3 pb-1">
          <button
            type="button"
            onClick={onBack}
            className={cn(
              'rounded-xl px-4 py-2.5 text-sm font-semibold text-ink-body ring-1 ring-inset ring-white/15',
              'transition-colors hover:bg-white/5',
            )}
          >
            ← Cards
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={isSaving}
            className="rounded-xl bg-emerald-400 px-6 py-2.5 text-sm font-bold text-emerald-950 transition-transform hover:scale-[1.02] disabled:opacity-50"
          >
            {isSaving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
