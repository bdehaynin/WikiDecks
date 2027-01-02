'use client';

/**
 * components/showcase-gallery.tsx
 * ---------------------------------------------------------------------------
 * One gallery of the profile showcase: how visitors see it, and the owner's
 * Edit view with its name, layout and cards. Edits stay in this component until
 * Done, which saves all of them at once.
 */

import { useState } from 'react';
import { Pencil, Plus, RefreshCw, Sparkles, X } from 'lucide-react';

import {
  errorMessage,
  getCollection,
  type CollectionCard,
  type ShowcaseCardView,
} from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { formatCount } from '@/lib/format';
import { RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { SHOWCASE_GALLERY_NAME_MAX_LENGTH } from '@/lib/showcase';
import {
  SHOWCASE_LAYOUTS,
  galleryPlaces,
  showcaseLayout,
  type ShowcaseLayoutId,
} from '@/lib/showcase-layouts';

import { OwnedCardPicker } from './owned-card-picker';
import { LayoutSketch, ShowcaseArrangement } from './showcase-arrangement';
import { WikiCard } from './wiki-card';

/** Layouts whose cards are large enough for the full type size on a computer. */
const LARGE_CARDS: ReadonlySet<ShowcaseLayoutId> = new Set(['classic', 'podium', 'fan']);

export interface GalleryDraft {
  index: number;
  name: string;
  layout: ShowcaseLayoutId;
  /** Copy ids by place, '' for an empty one. */
  cardIds: string[];
}

type Place = ShowcaseCardView | null;

interface EditState {
  name: string;
  layout: ShowcaseLayoutId;
  cards: Place[];
  /** The card whose actions are open. */
  selected: number | null;
}

function toShowcaseCard(card: CollectionCard): ShowcaseCardView {
  return {
    id: card.id,
    userCardId: card.userCardId,
    wikiTitle: card.wikiTitle,
    displayTitle: card.displayTitle,
    snippet: card.snippet,
    pageviews: card.pageviews,
    pageUrl: card.pageUrl,
    imageUrl: card.imageUrl,
    rarity: card.rarity,
    rarityLabel: card.rarityLabel,
    atk: card.atk,
    def: card.def,
    power: card.power,
    isSensitive: card.isSensitive ?? false,
    variant: {
      isFullArt: card.variant?.isFullArt ?? false,
      isShiny: card.variant?.isShiny ?? false,
    },
  };
}

/** Copies read to fill a gallery: enough to skip the extra copies of one card. */
const RAREST_READ = 100;

/** The rarest cards not in the gallery yet, one copy an article; none that shows blurred. */
export function rarestToAdd(
  owned: readonly CollectionCard[],
  places: readonly Place[],
  room: number,
): CollectionCard[] {
  const shown = new Set(places.map((card) => card?.id));
  return owned
    .filter((card) => {
      if (card.isSensitive || shown.has(card.id)) return false;
      shown.add(card.id);
      return true;
    })
    .slice(0, room);
}

function howMany(layout: { min: number; max: number }): string {
  return layout.min === layout.max ? `${layout.max} cards` : `${layout.min} to ${layout.max}`;
}

export function ShowcaseGallery({
  gallery,
  cards,
  isSelf,
  onSave,
}: {
  gallery: { index: number; name: string; layout?: ShowcaseLayoutId };
  /** The gallery's cards by place. */
  cards: Place[];
  isSelf: boolean;
  /** Saves the gallery; false keeps the Edit view open. */
  onSave?: (draft: GalleryDraft) => Promise<boolean>;
}) {
  const [edit, setEdit] = useState<EditState | null>(null);
  const [saving, setSaving] = useState(false);
  /** The place being filled: `replace` swaps its card, else empty places are filled from there. */
  const [picking, setPicking] = useState<{ place: number; replace: boolean } | null>(null);
  const [picked, setPicked] = useState<CollectionCard[]>([]);
  const [filling, setFilling] = useState(false);
  const [fillError, setFillError] = useState<string | null>(null);

  const canEdit = isSelf && onSave !== undefined;
  const layout = showcaseLayout(edit?.layout ?? gallery.layout);
  const current = edit?.cards ?? cards;
  const empty = !cards.some(Boolean);
  // A gallery with no card yet shows its owner the places to fill.
  const places = galleryPlaces(layout, current, edit !== null || (canEdit && empty));
  const filled = places.filter(Boolean).length;
  const leftOut = edit ? edit.cards.filter(Boolean).length - filled : 0;
  const selected = edit && edit.selected !== null ? places[edit.selected] : null;

  function startEditing(selectedPlace: number | null = null) {
    setEdit({ name: gallery.name, layout: layout.id, cards: places, selected: selectedPlace });
  }

  /** Change what stands in the places shown; cards the layout has no room for stay in the draft. */
  function setPlaces(next: Place[]) {
    setEdit((state) => {
      if (!state) return state;
      // By copy, not by object: a card picked again from the collection is a new object, and
      // stayed among the left out ones too, so a larger layout showed it twice.
      const placed = new Set([...places, ...next].map((card) => card?.userCardId));
      const others = state.cards.filter((card) => card && !placed.has(card.userCardId));
      const room = Array.from({ length: layout.max }, (_, i) => next[i] ?? null);
      return {
        ...state,
        cards: others.length ? [...room, ...others] : room,
        selected: null,
      };
    });
  }

  function chooseLayout(id: ShowcaseLayoutId) {
    setEdit((state) =>
      state && state.layout !== id
        ? // Closing up the cards keeps the first ones when the new layout has fewer places.
          { ...state, layout: id, cards: state.cards.filter(Boolean), selected: null }
        : state,
    );
  }

  function tapCard(place: number) {
    if (saving) return;
    if (!edit) return startEditing(place);
    if (edit.selected === null) return setEdit({ ...edit, selected: place });
    if (edit.selected === place) return setEdit({ ...edit, selected: null });
    const next = [...places];
    [next[edit.selected], next[place]] = [next[place]!, next[edit.selected]!];
    setPlaces(next);
  }

  function tapEmpty(place: number) {
    if (saving) return;
    if (!edit) startEditing();
    else if (edit.selected !== null && layout.fixed) {
      const next = [...places];
      [next[edit.selected], next[place]] = [null, next[edit.selected]!];
      setPlaces(next);
      return;
    }
    setPicked([]);
    setPicking({ place, replace: false });
  }

  function replaceWith(card: CollectionCard) {
    if (!picking) return;
    const next = [...places];
    const elsewhere = next.findIndex((entry) => entry?.userCardId === card.userCardId);
    if (elsewhere >= 0) next[elsewhere] = next[picking.place] ?? null;
    next[picking.place] = toShowcaseCard(card);
    setPlaces(next);
    setPicking(null);
  }

  /** Fill the tapped place first, then the empty ones after it, then the ones before. */
  function addPicked(chosen: CollectionCard[]) {
    if (!picking) return;
    const next = Array.from({ length: layout.max }, (_, i) => places[i] ?? null);
    const order = [...next.keys()].sort(
      (a, b) => Number(a < picking.place) - Number(b < picking.place) || a - b,
    );
    const free = order.filter((place) => !next[place]);
    chosen.forEach((card, i) => {
      const place = free[i];
      if (place !== undefined) next[place] = toShowcaseCard(card);
    });
    setPlaces(next);
    setPicking(null);
  }

  async function fillWithRarest() {
    if (filling || saving) return;
    setFilling(true);
    setFillError(null);
    try {
      const { cards: owned } = await getCollection({ sort: 'rarity', limit: RAREST_READ });
      const next = Array.from({ length: layout.max }, (_, i) => places[i] ?? null);
      const chosen = rarestToAdd(owned, next, next.filter((card) => !card).length);
      if (!chosen.length) {
        setFillError('You have no other cards to add.');
        return;
      }
      for (const card of chosen) next[next.indexOf(null)] = toShowcaseCard(card);
      if (edit) setPlaces(next);
      else setEdit({ name: gallery.name, layout: layout.id, cards: next, selected: null });
    } catch (error) {
      setFillError(errorMessage(error, 'Your cards could not be loaded.'));
    } finally {
      setFilling(false);
    }
  }

  async function save() {
    if (!edit || !onSave || saving) return;
    setSaving(true);
    try {
      const saved = await onSave({
        index: gallery.index,
        name: edit.name,
        layout: layout.id,
        cardIds: places.map((card) => card?.userCardId ?? ''),
      });
      if (saved) setEdit(null);
    } finally {
      setSaving(false);
    }
  }

  const freePlaces = layout.max - filled;
  const fillButton = (
    <button
      type="button"
      className="btn-ghost shrink-0 !px-3 !py-1.5"
      disabled={filling || saving}
      onClick={() => void fillWithRarest()}
    >
      <Sparkles className="h-4 w-4" aria-hidden />
      {filling ? 'Adding…' : 'Add my rarest'}
    </button>
  );

  return (
    <section className="space-y-4" aria-label={gallery.name}>
      {edit ? (
        <>
          <input
            aria-label="Gallery name"
            maxLength={SHOWCASE_GALLERY_NAME_MAX_LENGTH}
            value={edit.name}
            onChange={(event) => setEdit({ ...edit, name: event.target.value })}
            className="w-full max-w-md rounded-lg border border-white/25 bg-black/30 px-3 py-2 text-base font-medium text-white placeholder:text-slate-300 focus:border-emerald-300 focus:outline-none sm:text-sm"
          />
          <div
            role="group"
            aria-label="Layout"
            className="grid grid-cols-5 gap-1.5 lg:grid-cols-10"
          >
            {SHOWCASE_LAYOUTS.map((entry) => {
              const active = entry.id === layout.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => chooseLayout(entry.id)}
                  className={cn(
                    'flex min-w-0 flex-col items-center gap-1 rounded-lg px-0.5 py-2 text-center ring-inset transition-colors',
                    active
                      ? 'bg-emerald-400/20 text-emerald-200 ring-2 ring-emerald-300'
                      : 'bg-black/20 text-slate-200 ring-1 ring-white/20 hover:bg-white/10',
                  )}
                >
                  <LayoutSketch layout={entry.id} />
                  <span className="flex min-h-[2.2em] items-center text-[11px] font-semibold leading-[1.1]">
                    {entry.name}
                  </span>
                  <span className="text-[10px] leading-none opacity-80">{howMany(entry)}</span>
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <h4 className="min-w-0 font-medium text-white [overflow-wrap:anywhere]">
            {gallery.name}
          </h4>
          {canEdit ? (
            <div className="flex shrink-0 gap-2">
              {empty ? fillButton : null}
              <button
                type="button"
                className="btn-ghost shrink-0 !px-3 !py-1.5"
                aria-label={`Edit ${gallery.name}`}
                onClick={() => startEditing()}
              >
                <Pencil className="h-4 w-4" aria-hidden />
                Edit
              </button>
            </div>
          ) : null}
        </div>
      )}

      <ShowcaseArrangement
        layout={layout.id}
        count={places.length}
        renderPlace={(place) => {
          const card = places[place];
          if (card)
            return (
              <div
                className={cn(
                  'rounded-2xl',
                  edit?.selected === place &&
                    'ring-4 ring-emerald-300 ring-offset-2 ring-offset-slate-800',
                )}
              >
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
                  gridDensity={LARGE_CARDS.has(layout.id) ? 'medium' : 'small'}
                  onSelect={canEdit ? () => tapCard(place) : undefined}
                  selectLabel={
                    selected && edit?.selected !== place
                      ? `Swap ${selected.displayTitle} with ${card.displayTitle}`
                      : `Edit ${card.displayTitle}, place ${place + 1}`
                  }
                />
              </div>
            );
          if (!canEdit || (!edit && !empty)) return null;
          return (
            <button
              type="button"
              onClick={() => tapEmpty(place)}
              aria-label={`Add a card, place ${place + 1}`}
              className="grid aspect-[5/7] w-full place-items-center rounded-2xl border-2 border-dashed border-white/40 bg-slate-800/80 text-slate-100 transition hover:border-emerald-300 hover:text-emerald-200"
            >
              <Plus className="h-6 w-6" aria-hidden />
            </button>
          );
        }}
      />

      {edit ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-h-10 min-w-0 flex-wrap items-center gap-2 text-sm text-slate-100">
            {selected && edit.selected !== null ? (
              <>
                <button
                  type="button"
                  className="btn-ghost max-sm:!px-3"
                  onClick={() => {
                    setPicked([]);
                    setPicking({ place: edit.selected!, replace: true });
                  }}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden />
                  Replace
                </button>
                <button
                  type="button"
                  className="btn-ghost max-sm:!px-3"
                  onClick={() =>
                    setPlaces(places.map((card, i) => (i === edit.selected ? null : card)))
                  }
                >
                  <X className="h-4 w-4" aria-hidden />
                  Remove
                </button>
                {filled > 1 ? (
                  <span className="max-sm:max-w-24 max-sm:text-xs">
                    or tap another card to swap
                  </span>
                ) : null}
              </>
            ) : (
              <>
                <span role="status">
                  {filled} / {formatCount(layout.max, 'card')}
                  {leftOut > 0 ? ` · ${formatCount(leftOut, 'card')} will be left out` : ''}
                </span>
                {freePlaces > 0 && leftOut === 0 ? fillButton : null}
              </>
            )}
          </div>
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              className="btn-ghost"
              disabled={saving}
              onClick={() => setEdit(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={saving || !edit.name.trim()}
              onClick={() => void save()}
            >
              {saving ? 'Saving…' : 'Done'}
            </button>
          </div>
        </div>
      ) : null}

      {fillError ? (
        <p role="alert" className="text-sm text-amber-200">
          {fillError}
        </p>
      ) : null}

      {picking ? (
        picking.replace || freePlaces <= 1 ? (
          <OwnedCardPicker
            onClose={() => setPicking(null)}
            excludedIds={
              picking.replace
                ? undefined
                : new Set(places.flatMap((card) => (card ? [card.userCardId] : [])))
            }
            onSelect={(card) => (picking.replace ? replaceWith(card) : addPicked([card]))}
          />
        ) : (
          <OwnedCardPicker
            title="Choose cards"
            onClose={() => setPicking(null)}
            excludedIds={new Set(places.flatMap((card) => (card ? [card.userCardId] : [])))}
            selectedIds={new Set(picked.map((card) => card.userCardId))}
            selectionFull={picked.length >= freePlaces}
            onSelect={(card) =>
              setPicked((list) =>
                list.some((entry) => entry.userCardId === card.userCardId)
                  ? list.filter((entry) => entry.userCardId !== card.userCardId)
                  : list.length < freePlaces
                    ? [...list, card]
                    : list,
              )
            }
            footer={
              <button
                type="button"
                className="btn-primary w-full sm:ml-auto sm:w-auto"
                disabled={picked.length === 0}
                onClick={() => addPicked(picked)}
              >
                {picked.length
                  ? `Add ${formatCount(picked.length, 'card')}`
                  : `Choose up to ${freePlaces}`}
              </button>
            }
          />
        )
      ) : null}
    </section>
  );
}
