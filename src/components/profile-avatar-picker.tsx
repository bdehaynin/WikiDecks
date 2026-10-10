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
import { Loader2, Search, X } from 'lucide-react';

import { avatarObjectPosition, type AvatarCardView } from '@/lib/avatar';
import type { RarityTier } from '@/lib/scoring';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';

import { RarityBadge } from './rarity-badge';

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

function ModalShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-zinc-950 ring-1 ring-white/10 sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 pb-1 pt-4">
          <h2 className="text-base font-bold text-white">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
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
    <ModalShell title="Photo de profil" onClose={onClose}>
      <p className="px-4 text-sm font-medium text-emerald-400">
        Modifier le cadrage de la photo actuelle
      </p>
      <div className="px-4 pt-3">
        <label htmlFor="avatar-card-search" className="sr-only">
          Rechercher une carte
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
            placeholder="Rechercher une carte..."
            className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2.5 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
        </div>
      </div>

      <div className="min-h-48 flex-1 overflow-y-auto px-4 py-3">
        {isLoading ? (
          <div className="flex h-48 items-center justify-center" aria-busy="true">
            <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
            <span className="sr-only">Chargement de la collection</span>
          </div>
        ) : filtered.length === 0 ? (
          <p className="px-2 py-10 text-center text-sm text-slate-500">
            {cards.length === 0
              ? 'Aucune carte pour le moment - ouvrez un booster pour choisir une photo.'
              : 'Aucune carte ne correspond à cette recherche.'}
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
                  <span className="block px-3 pb-1 pt-2 text-center text-sm font-semibold leading-tight text-slate-100">
                    {card.displayTitle}
                  </span>
                  {card.snippet ? (
                    <span className="block truncate px-3 text-center text-[11px] text-slate-400">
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
            {isRemoving ? 'Suppression...' : 'Supprimer la photo'}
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
        <label htmlFor={id} className="text-slate-300">
          {label}
        </label>
        <span className="font-mono tabular-nums text-slate-400">{value}%</span>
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
    <ModalShell title="Ajuster le cadrage" onClose={onClose}>
      <div className="space-y-5 overflow-y-auto px-4 py-3">
        <p className="text-sm text-slate-400">
          {current && current.cardId === card.cardId
            ? `Recentrez « ${card.displayTitle} » dans le cercle.`
            : `Déplacez le point focal pour centrer le sujet dans le cercle.`}
        </p>

        <div className="flex justify-center">
          {card.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- Wikipedia/Commons artwork URL
            <img
              src={card.imageUrl}
              alt={`Cadrage de ${card.displayTitle}`}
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
              'rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-200 ring-1 ring-inset ring-white/15',
              'transition-colors hover:bg-white/5',
            )}
          >
            ← Cartes
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={isSaving}
            className="rounded-xl bg-emerald-400 px-6 py-2.5 text-sm font-bold text-emerald-950 transition-transform hover:scale-[1.02] disabled:opacity-50"
          >
            {isSaving ? 'Enregistrement...' : 'Enregistrer'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
