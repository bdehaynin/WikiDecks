'use client';

import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';

import {
  deleteBattleDeck,
  errorMessage,
  listBattleDecks,
  saveBattleDeck,
  type CollectionCard,
  type SavedDeck,
} from '@/lib/api-client';

/** What deck selection needs from a card. */
export type DeckCard = Pick<
  CollectionCard,
  'userCardId' | 'id' | 'displayTitle' | 'imageUrl' | 'rarity' | 'atk' | 'def'
>;

/**
 * Saved decks during Wiki Battle deck selection: load one with a click, or
 * save the three cards currently chosen under a name.
 */
export function SavedDecks({
  deck,
  onLoad,
}: {
  deck: readonly DeckCard[];
  onLoad: (cards: DeckCard[], note: string | null) => void;
}) {
  const [decks, setDecks] = useState<SavedDeck[] | null>(null);
  const [limit, setLimit] = useState(10);
  const [name, setName] = useState('');
  const [naming, setNaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const result = await listBattleDecks();
      setDecks(result.decks);
      setLimit(result.limit);
    } catch (cause) {
      setDecks([]);
      setMessage(errorMessage(cause, 'Could not load your saved decks.'));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const load = (saved: SavedDeck) => {
    const ready = saved.cards.filter((card) => !card.unavailable);
    const skipped = saved.cards.length - ready.length + saved.missing;
    onLoad(
      ready,
      skipped === 0
        ? null
        : `${skipped} ${skipped === 1 ? 'card from this deck is' : 'cards from this deck are'} not available right now. Choose ${skipped === 1 ? 'a replacement' : 'replacements'}.`,
    );
  };

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    setMessage(null);
    try {
      await saveBattleDeck(
        trimmed,
        deck.map((card) => card.userCardId),
      );
      setNaming(false);
      setName('');
      setMessage(`Saved “${trimmed}”.`);
      await refresh();
    } catch (cause) {
      setMessage(errorMessage(cause, 'Could not save the deck.'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (saved: SavedDeck) => {
    setBusy(true);
    setMessage(null);
    try {
      await deleteBattleDeck(saved.id);
      setDecks((current) => current?.filter((d) => d.id !== saved.id) ?? null);
    } catch (cause) {
      setMessage(errorMessage(cause, 'Could not delete the deck.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl bg-surface-sunken p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="flex-1 text-sm font-semibold text-ink">Saved decks</h3>
        {deck.length === 3 && !naming ? (
          <button
            type="button"
            className="btn-ghost text-sm"
            disabled={busy || (decks?.length ?? 0) >= limit}
            onClick={() => {
              setName(`Deck ${(decks?.length ?? 0) + 1}`);
              setNaming(true);
            }}
          >
            Save these three
          </button>
        ) : null}
      </div>
      {naming ? (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label className="sr-only" htmlFor="deck-name">
            Deck name
          </label>
          <input
            id="deck-name"
            className="min-w-0 flex-1 rounded-lg border border-surface-border bg-surface-raised px-3 py-2 text-sm text-ink-body placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            maxLength={40}
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoFocus
          />
          <button type="submit" className="btn-primary" disabled={busy || !name.trim()}>
            Save
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={busy}
            onClick={() => setNaming(false)}
          >
            Cancel
          </button>
        </form>
      ) : null}
      {decks === null ? (
        <p className="text-sm text-ink-muted">Loading…</p>
      ) : decks.length === 0 ? (
        <p className="text-sm text-ink-muted">
          No saved decks yet. Choose three cards, then save them to reuse in later battles.
        </p>
      ) : (
        <ul className="space-y-2">
          {decks.map((saved) => {
            const ready = saved.cards.filter((card) => !card.unavailable).length;
            return (
              <li key={saved.id} className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{saved.name}</p>
                  <p className="truncate text-xs text-ink-muted">
                    {saved.cards.map((card) => card.displayTitle).join(' · ') || 'No cards left'}
                    {ready < 3 ? ` · ${ready}/3 available` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn-ghost text-sm"
                  disabled={busy || ready === 0}
                  onClick={() => load(saved)}
                >
                  Load
                </button>
                <button
                  type="button"
                  className="btn-ghost p-1"
                  aria-label={`Delete ${saved.name}`}
                  disabled={busy}
                  onClick={() => void remove(saved)}
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {message ? (
        <p role="status" className="text-sm text-ink-secondary">
          {message}
        </p>
      ) : null}
    </div>
  );
}
