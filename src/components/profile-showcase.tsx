'use client';

/**
 * components/profile-showcase.tsx
 * ---------------------------------------------------------------------------
 * The customizable card showcase: a themed frame of unlockable slots.
 *
 * `ProfileShowcaseComponent` renders the frame (active theme background,
 * picked cards or the strongest fallback, locked slots with the unlock
 * action) on self and public profiles alike - only the owner sees the edit
 * and unlock buttons. `ProfileShowcaseEditModal` collects the curation: a
 * slot picker over the player's copies plus the theme picker (locked
 * affordable themes are bought on save). Coins and persistence stay with
 * the caller (`ProfileView`); these components only collect intent.
 */

import { useEffect, useMemo, useState } from 'react';
import { Loader2, Lock, Plus, Search, Trophy, X } from 'lucide-react';

import {
  errorMessage,
  getCollection,
  type CollectionCard,
  type ProfileShowcaseView,
} from '@/lib/api-client';
import {
  SHOWCASE_SLOT_COST,
  SHOWCASE_THEMES,
  defaultShowcaseTheme,
  showcaseThemeById,
  type ShowcaseTheme,
} from '@/lib/showcase';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { RarityBadge } from './rarity-badge';
import type { RarityTier } from '@/lib/scoring';
import { useToast } from './toast-provider';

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
}: {
  showcase: ProfileShowcaseView;
  isSelf: boolean;
  isUnlocking: boolean;
  onEdit: () => void;
  onUnlock: () => void;
}) {
  const theme = showcaseThemeById(showcase.theme) ?? defaultShowcaseTheme();
  const filled = showcase.cards.slice(0, showcase.slots);
  const emptyCount = Math.max(0, showcase.slots - filled.length);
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
            Card Showcase
          </h3>
          {!showcase.customized ? (
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-slate-300 ring-1 ring-inset ring-white/10">
              Strongest cards
            </span>
          ) : null}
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
                Edit Showcase
              </button>
            ) : null}
          </span>
        </div>

        {filled.length === 0 && !isSelf ? (
          <p className="py-6 text-center text-sm text-slate-400">
            No cards featured yet - the frame fills as the binder grows.
          </p>
        ) : (
          <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {filled.map((card) => (
              <li
                key={card.userCardId}
                className="overflow-hidden rounded-xl bg-black/40 ring-1 ring-white/10"
              >
                {card.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- Wikipedia/Commons artwork URL
                  <img
                    src={card.imageUrl}
                    alt=""
                    loading="lazy"
                    className="aspect-square w-full object-cover object-center"
                  />
                ) : (
                  <span
                    aria-hidden
                    className="flex aspect-square w-full items-center justify-center bg-white/5 text-2xl font-bold uppercase text-slate-500"
                  >
                    {card.displayTitle.charAt(0)}
                  </span>
                )}
                <span className="block truncate px-2.5 pt-2 text-sm font-medium text-slate-100">
                  {card.displayTitle}
                </span>
                <span className="flex items-center justify-between px-2.5 pb-1 pt-1">
                  <RarityBadge
                    rarity={card.rarity as RarityTier}
                    className="!px-2 !py-px !text-[10px]"
                  />
                  <span className="font-mono text-[11px] tabular-nums text-amber-300">
                    {formatNumber(card.power)}
                  </span>
                </span>
                <span className="block px-2.5 pb-2 font-mono text-[11px] tabular-nums text-slate-400">
                  {card.atk} ATK · {card.def} DEF
                </span>
              </li>
            ))}
            {Array.from({ length: emptyCount }, (_, i) => (
              <li
                key={`empty-${i}`}
                className="flex min-h-40 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-white/15 bg-black/20 px-3 py-6 text-center"
              >
                <Plus className="h-4 w-4 text-slate-500" aria-hidden />
                <span className="text-xs text-slate-500">
                  {isSelf ? 'Empty slot - Edit to feature a card' : 'Empty slot'}
                </span>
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
 * Clicking a collection card fills the first empty slot; the × on a framed
 * pick clears it. Locked themes show their price and are bought on save.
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
  const { notify } = useToast();
  const [picks, setPicks] = useState<string[]>(() =>
    showcase.cards.slice(0, showcase.slots).map((card) => card.userCardId),
  );
  const [themeId, setThemeId] = useState(showcase.theme);
  const [copies, setCopies] = useState<CollectionCard[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    void getCollection({ limit: 500 })
      .then((collection) => {
        if (!cancelled) setCopies(collection.cards);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          notify(errorMessage(cause, 'Could not load your collection.'));
          onClose();
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [notify, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return copies;
    return copies.filter(
      (card) =>
        card.displayTitle.toLowerCase().includes(q) || card.snippet.toLowerCase().includes(q),
    );
  }, [copies, query]);

  const picked = new Set(picks);
  const full = picks.length >= showcase.slots;
  const theme = showcaseThemeById(themeId) ?? defaultShowcaseTheme();
  const themeLocked = !showcase.ownedThemes.includes(theme.id);
  const themeCost = themeLocked ? theme.priceCoins : 0;

  function addPick(userCardId: string) {
    if (picked.has(userCardId) || full) return;
    setPicks((prev) => [...prev, userCardId]);
  }

  function removePick(userCardId: string) {
    setPicks((prev) => prev.filter((id) => id !== userCardId));
  }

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
          <h2 className="text-base font-bold text-white">Edit Showcase</h2>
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
          {/* ------------------------------------------------ Slots */}
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Featured ({picks.length}/{showcase.slots})
            </p>
            {picks.length === 0 ? (
              <p className="rounded-lg bg-surface-sunken px-3 py-3 text-center text-xs text-slate-500 ring-1 ring-surface-border">
                No picks yet - tap a card below to frame it. Empty frames show your strongest.
              </p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {picks.map((id) => {
                  const copy = copies.find((entry) => entry.userCardId === id);
                  return (
                    <li
                      key={id}
                      className="flex items-center gap-2 rounded-lg bg-surface-sunken py-1 pl-1 pr-2 ring-1 ring-surface-border"
                    >
                      {copy?.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- Wikipedia/Commons artwork URL
                        <img
                          src={copy.imageUrl}
                          alt=""
                          width={28}
                          height={28}
                          className="h-7 w-7 rounded-md object-cover"
                        />
                      ) : null}
                      <span className="max-w-32 truncate text-xs text-slate-200">
                        {copy?.displayTitle ?? '…'}
                      </span>
                      <button
                        type="button"
                        onClick={() => removePick(id)}
                        aria-label={`Remove ${copy?.displayTitle ?? 'pick'}`}
                        className="rounded p-0.5 text-slate-500 transition-colors hover:text-red-300"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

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

          {/* ------------------------------------------------ Collection */}
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Your cards
            </p>
            <div className="relative mb-2">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                aria-hidden
              />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search your collection..."
                aria-label="Search your collection"
                className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
            </div>
            {isLoading ? (
              <div className="flex h-32 items-center justify-center" aria-busy="true">
                <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
                <span className="sr-only">Loading collection</span>
              </div>
            ) : filtered.length === 0 ? (
              <p className="rounded-lg bg-surface-sunken px-3 py-6 text-center text-xs text-slate-500 ring-1 ring-surface-border">
                No cards match - open a pack to grow the binder.
              </p>
            ) : (
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {filtered.map((card) => {
                  const selected = picked.has(card.userCardId);
                  const disabled = !selected && full;
                  return (
                    <li key={card.userCardId}>
                      <button
                        type="button"
                        onClick={() => addPick(card.userCardId)}
                        disabled={disabled}
                        aria-pressed={selected}
                        title={card.displayTitle}
                        className={cn(
                          'block w-full overflow-hidden rounded-xl ring-1 transition-transform',
                          selected
                            ? 'ring-2 ring-emerald-400'
                            : 'ring-white/10 hover:scale-[1.02] hover:ring-white/25',
                          disabled && 'cursor-not-allowed opacity-40 hover:scale-100',
                        )}
                      >
                        {card.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element -- Wikipedia/Commons artwork URL
                          <img
                            src={card.imageUrl}
                            alt=""
                            loading="lazy"
                            className="aspect-square w-full object-cover object-center"
                          />
                        ) : (
                          <span
                            aria-hidden
                            className="flex aspect-square w-full items-center justify-center bg-white/5 text-xl font-bold uppercase text-slate-600"
                          >
                            {card.displayTitle.charAt(0)}
                          </span>
                        )}
                        <span className="block truncate bg-surface-sunken px-2 py-1 text-[11px] text-slate-200">
                          {card.displayTitle}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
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
