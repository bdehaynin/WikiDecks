'use client';

import { useEffect, useState } from 'react';
import { Link2, Plus, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { getDeckLinks, type CollectionCard } from '@/lib/api-client';
import { BATTLE_DECK_CARDS, BATTLE_UNAVAILABLE_LOCKS } from '@/lib/wiki-battle';
import { tacticalQuestionsForRarity } from '@/lib/battles';
import { battleAttack } from '@/lib/linked-cards';
import { RARITY_LABELS } from '@/lib/scoring';
import { RARITY_COLORS, RARITY_TEXT } from '@/lib/rarity-styles';
import { useArtworkBlur, useBlockedWords } from '@/lib/settings';
import { matchesBlockedWords } from '@/lib/content-preferences';
import { formatCount } from '@/lib/format';
import { artworkMonogram } from '@/lib/card-monogram';
import { TrendingFlame } from '@/components/wiki-battle-shared';
import { usePictureFailed } from '@/components/use-picture-failed';
import type { DeckCard } from '@/components/saved-decks';

/** Catalogue ids of the chosen cards linked to another chosen card. */
export function useDeckLinks(cardIds: string[]): Set<string> {
  const key = [...cardIds].sort().join(',');
  const [linked, setLinked] = useState<{ key: string; ids: Set<string> }>({
    key: '',
    ids: new Set(),
  });
  useEffect(() => {
    if (key.split(',').filter(Boolean).length < 2) return;
    let cancelled = false;
    getDeckLinks(key.split(','))
      .then(({ linkedIds }) => {
        if (!cancelled) setLinked({ key, ids: new Set(linkedIds) });
      })
      .catch(() => {
        if (!cancelled) setLinked({ key, ids: new Set() });
      });
    return () => {
      cancelled = true;
    };
  }, [key]);
  return linked.key === key ? linked.ids : new Set();
}

/**
 * Why a copy cannot join this deck right now, or null. A copy in an auction
 * or another battle is locked, and a deck plays each article only once.
 */
export function deckUnavailableReason(
  card: Pick<CollectionCard, 'id' | 'userCardId' | 'inAuction' | 'lockReason'>,
  deck: readonly Pick<DeckCard, 'id' | 'userCardId'>[],
): string | null {
  const lock = card.inAuction ? 'Auction' : card.lockReason;
  if (lock && BATTLE_UNAVAILABLE_LOCKS.includes(lock)) {
    return lock === 'Auction' ? 'In auction' : 'In battle';
  }
  if (deck.some((chosen) => chosen.id === card.id && chosen.userCardId !== card.userCardId)) {
    return 'Already in deck';
  }
  return null;
}

/** The strongest free deck among `cards`: highest ATK + DEF, three different articles. */
export function strongestDeck(cards: readonly CollectionCard[]): CollectionCard[] {
  const deck: CollectionCard[] = [];
  for (const card of [...cards].sort((a, b) => b.atk + b.def - (a.atk + a.def))) {
    if (deck.length === BATTLE_DECK_CARDS) break;
    if (!deckUnavailableReason(card, deck)) deck.push(card);
  }
  return deck;
}

/** Starting HP, total attack (linked bonus included) and linked count. */
export function deckTotals(deck: readonly DeckCard[], linkedIds: ReadonlySet<string>) {
  return {
    hp: deck.reduce((sum, card) => sum + card.def, 0),
    atk: deck.reduce(
      (sum, card) => sum + battleAttack({ atk: card.atk, linked: linkedIds.has(card.id) }),
      0,
    ),
    linked: deck.filter((card) => linkedIds.has(card.id)).length,
  };
}

/** "Starting HP 15,431 · Total ATK 24,200 · 2 linked +10%". */
export function DeckSummary({
  deck,
  linkedIds,
  className,
}: {
  deck: readonly DeckCard[];
  linkedIds: ReadonlySet<string>;
  className?: string;
}) {
  const totals = deckTotals(deck, linkedIds);
  return (
    <p className={cn('flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink-secondary', className)}>
      <span>
        Starting HP{' '}
        <strong className="font-mono text-ink">{totals.hp.toLocaleString('en-US')}</strong>
      </span>
      <span aria-hidden className="max-sm:hidden">
        ·
      </span>
      <span>
        Total ATK{' '}
        <strong className="font-mono text-ink">{totals.atk.toLocaleString('en-US')}</strong>
      </span>
      {totals.linked ? (
        <>
          <span aria-hidden className="max-sm:hidden">
            ·
          </span>
          <span className="inline-flex items-center gap-1 text-violet-700 dark:text-violet-300">
            <Link2 className="h-3.5 w-3.5" aria-hidden />
            {totals.linked} linked +10%
          </span>
        </>
      ) : null}
    </p>
  );
}

function SlotArt({ card, className }: { card: DeckCard; className?: string }) {
  const [blur] = useArtworkBlur();
  const [words] = useBlockedWords();
  const blurred =
    blur &&
    (('isSensitive' in card && Boolean(card.isSensitive)) ||
      matchesBlockedWords(words, card.displayTitle));
  const { failed, picture } = usePictureFailed(card.imageUrl);
  return card.imageUrl && !failed ? (
    <div className={cn('overflow-hidden', className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- Wikimedia artwork URL */}
      <img
        {...picture}
        src={card.imageUrl}
        alt=""
        draggable={false}
        className={cn('h-full w-full object-cover', blurred && 'scale-110 blur-[8px]')}
      />
    </div>
  ) : (
    <div
      className={cn(
        'flex items-center justify-center bg-blue-500/10 text-2xl text-blue-700 dark:text-blue-300',
        className,
      )}
    >
      {artworkMonogram(card.displayTitle)}
    </div>
  );
}

/**
 * The deck being built, as three card-shaped slots in one row, phones
 * included. A filled slot shows art, title, rarity, ATK and DEF and a small ×
 * to take the card out; an empty slot opens the card picker.
 */
export function DeckSlots({
  deck,
  linkedIds,
  trendingKeys,
  onRemove,
  onAdd,
}: {
  deck: readonly DeckCard[];
  linkedIds: ReadonlySet<string>;
  trendingKeys?: (title: string) => boolean;
  onRemove: (card: DeckCard) => void;
  onAdd: () => void;
}) {
  return (
    <ul className="mx-auto grid w-full max-w-xl grid-cols-3 gap-2 sm:gap-4">
      {Array.from({ length: BATTLE_DECK_CARDS }, (_, index) => {
        const card = deck[index];
        if (!card) {
          return (
            <li key={`empty-${index}`}>
              <button
                type="button"
                onClick={onAdd}
                className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-blue-400/40 bg-blue-500/5 p-2 text-center text-xs font-medium text-blue-700 transition-colors hover:bg-blue-500/10 dark:text-blue-300 sm:text-sm"
              >
                <Plus className="h-6 w-6" aria-hidden />
                Add a card
              </button>
            </li>
          );
        }
        const linked = linkedIds.has(card.id);
        const questions = tacticalQuestionsForRarity(card.rarity);
        return (
          <li key={card.userCardId} className="min-w-0">
            <div
              className="relative grid h-full grid-cols-1 overflow-hidden rounded-xl border-2 bg-surface-sunken"
              style={{ borderColor: RARITY_COLORS[card.rarity].base }}
            >
              {/* Keeps the card shape, yet lets a long title make the slot taller. */}
              <div aria-hidden className="col-start-1 row-start-1 aspect-[3/4]" />
              <div className="col-start-1 row-start-1 flex min-w-0 flex-col">
                <SlotArt card={card} className="aspect-[16/9] w-full shrink-0" />
                <button
                  type="button"
                  aria-label={`Remove ${card.displayTitle}`}
                  onClick={() => onRemove(card)}
                  className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-full bg-slate-950/70 text-white shadow hover:bg-slate-950/90"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
                {linked ? (
                  <span
                    title="Linked on Wikipedia to another card in this deck: +10% attack"
                    className="absolute left-1 top-1 inline-flex items-center gap-0.5 rounded-full bg-violet-600/90 px-1.5 py-0.5 text-[10px] font-bold text-white shadow"
                  >
                    <Link2 className="h-3 w-3" aria-hidden />
                    +10%
                  </span>
                ) : null}
                <div className="flex flex-1 flex-col gap-0.5 p-1.5 sm:p-2.5">
                  <p className="flex items-start gap-1 text-xs font-semibold leading-tight text-ink sm:text-sm">
                    <span className="line-clamp-2 break-words">{card.displayTitle}</span>
                    {trendingKeys?.(card.displayTitle) ? <TrendingFlame /> : null}
                  </p>
                  <p
                    className={cn(
                      'shrink-0 truncate text-[10px] font-semibold uppercase tracking-wide',
                      RARITY_TEXT[card.rarity],
                    )}
                  >
                    {RARITY_LABELS[card.rarity]}
                  </p>
                  <div className="mt-auto space-y-0.5 font-mono text-[10px] sm:text-xs">
                    <p className="truncate text-red-700 dark:text-red-300">
                      {battleAttack({ atk: card.atk, linked }).toLocaleString('en-US')} ATK
                    </p>
                    <p className="truncate text-blue-700 dark:text-blue-300">
                      {card.def.toLocaleString('en-US')} DEF
                    </p>
                    <p className="truncate font-sans text-ink-muted">
                      {formatCount(questions, 'question')}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The bar under the card picker while a deck is built: the three picks as
 * small slots, the live totals, and the button that puts them in the deck.
 */
export function DeckPickerFooter({
  draft,
  note,
  onConfirm,
  onUntick,
}: {
  draft: readonly DeckCard[];
  note: string | null;
  onConfirm: () => void;
  onUntick: (card: DeckCard) => void;
}) {
  const linkedIds = useDeckLinks(draft.map((card) => card.id));
  return (
    <div className="-mx-1 space-y-2 border-t border-surface-border pt-3">
      <div className="flex flex-wrap items-center gap-3">
        <ul className="flex gap-2" aria-label="Chosen cards">
          {Array.from({ length: BATTLE_DECK_CARDS }, (_, index) => {
            const card = draft[index];
            return (
              <li key={card?.userCardId ?? `empty-${index}`}>
                {card ? (
                  <button
                    type="button"
                    onClick={() => onUntick(card)}
                    aria-label={`Untick ${card.displayTitle}`}
                    title={card.displayTitle}
                    className="relative block h-14 w-11 overflow-hidden rounded-lg border-2"
                    style={{ borderColor: RARITY_COLORS[card.rarity].base }}
                  >
                    <SlotArt card={card} className="h-full w-full" />
                    <span className="absolute right-0 top-0 grid h-4 w-4 place-items-center rounded-bl-md bg-slate-950/75 text-white">
                      <X className="h-3 w-3" aria-hidden />
                    </span>
                  </button>
                ) : (
                  <span className="block h-14 w-11 rounded-lg border-2 border-dashed border-surface-border" />
                )}
              </li>
            );
          })}
        </ul>
        <div className="min-w-0 flex-1">
          {draft.length ? (
            <DeckSummary deck={draft} linkedIds={linkedIds} className="text-xs sm:text-sm" />
          ) : null}
        </div>
        <button
          type="button"
          className="btn-primary w-full sm:w-auto"
          disabled={draft.length === 0}
          onClick={onConfirm}
        >
          Add to deck ({draft.length}/{BATTLE_DECK_CARDS})
        </button>
      </div>
      {note ? (
        <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
          {note}
        </p>
      ) : null}
    </div>
  );
}
