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

import { ConfirmDialog } from './confirm-dialog';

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
  const [name, setName] = useState('');
  const [naming, setNaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const result = await listBattleDecks();
      setDecks(result.decks);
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

  const [deleting, setDeleting] = useState<SavedDeck | null>(null);

  const [replacing, setReplacing] = useState<SavedDeck | null>(null);

  // Saving under a name in use replaces that deck, so ask first.
  const saveOrAsk = () => {
    const taken = decks?.find((saved) => saved.name === name.trim().replace(/\s+/g, ' '));
    if (taken) setReplacing(taken);
    else void save();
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
      setDeleting(null);
    }
  };

  // Nothing saved, nothing to save yet and nothing to say: no empty box.
  if (!decks?.length && deck.length < 3 && !message && !naming) return null;

  return (
    <div className="space-y-3 rounded-xl bg-surface-sunken p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="flex-1 text-sm font-semibold text-ink">Saved decks</h3>
        {deck.length === 3 && !naming ? (
          <button
            type="button"
            className="btn-ghost text-sm"
            disabled={busy}
            onClick={() => {
              const names = new Set(decks?.map((saved) => saved.name));
              let number = 1;
              while (names.has(`Deck ${number}`)) number += 1;
              setName(`Deck ${number}`);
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
            saveOrAsk();
          }}
        >
          <label className="sr-only" htmlFor="deck-name">
            Deck name
          </label>
          <input
            id="deck-name"
            className="min-w-0 flex-1 rounded-lg border border-surface-border bg-surface-raised px-3 py-2 text-sm text-ink-body placeholder:text-ink-muted focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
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
        <p className="text-sm text-ink-muted">No saved decks yet.</p>
      ) : (
        <ul className="-mx-1 flex gap-2 overflow-x-auto overscroll-x-contain px-1 pb-1">
          {decks.map((saved) => {
            const ready = saved.cards.filter((card) => !card.unavailable).length;
            const titles =
              saved.cards.map((card) => card.displayTitle).join(' · ') || 'No cards left';
            return (
              <li
                key={saved.id}
                className="flex shrink-0 items-center rounded-full bg-surface-raised ring-1 ring-inset ring-surface-border"
              >
                <button
                  type="button"
                  className="max-w-[14rem] truncate rounded-l-full py-1.5 pl-3 pr-2 text-sm font-medium text-ink hover:text-emerald-700 disabled:opacity-50 dark:hover:text-emerald-300"
                  title={`Load ${saved.name}: ${titles}`}
                  aria-label={`Load ${saved.name}: ${titles}`}
                  disabled={busy || ready === 0}
                  onClick={() => load(saved)}
                >
                  {saved.name}
                  {ready < 3 ? (
                    <span className="ml-1 text-xs font-normal text-ink-muted">{ready}/3</span>
                  ) : null}
                </button>
                <button
                  type="button"
                  className="rounded-r-full py-1.5 pl-1 pr-2.5 text-ink-muted hover:text-red-600 dark:hover:text-red-300"
                  aria-label={`Delete ${saved.name}`}
                  disabled={busy}
                  onClick={() => setDeleting(saved)}
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {deleting ? (
        <ConfirmDialog
          title={`Delete “${deleting.name}”?`}
          confirmLabel="Delete"
          danger
          busy={busy}
          onConfirm={() => void remove(deleting)}
          onCancel={() => setDeleting(null)}
        />
      ) : null}
      {replacing ? (
        <ConfirmDialog
          title={`Replace “${replacing.name}”?`}
          confirmLabel="Replace"
          danger
          busy={busy}
          onConfirm={() => void save().then(() => setReplacing(null))}
          onCancel={() => setReplacing(null)}
        >
          Its cards will be replaced with the three you chose.
        </ConfirmDialog>
      ) : null}
      {message ? (
        <p role="status" className="text-sm text-ink-secondary">
          {message}
        </p>
      ) : null}
    </div>
  );
}
