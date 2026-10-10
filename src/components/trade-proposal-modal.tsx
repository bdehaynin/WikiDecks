'use client';

/**
 * components/trade-proposal-modal.tsx
 * ---------------------------------------------------------------------------
 * Reusable "Propose Trade" modal: pick copies from your inventory and from
 * the other player's public inventory, compare totals, and send the proposal.
 *
 * Used by the trades hub (after a username lookup) and by the guild roster.
 * The receiver is fixed by props - looking them up is the caller's job.
 */

import { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';

import {
  ApiError,
  createTrade,
  errorMessage,
  getCollection,
  getPublicInventory,
  type CollectionCard,
  type PublicInventoryCard,
} from '@/lib/api-client';
import type { RarityTier } from '@/lib/scoring';
import { copyTags } from '@/lib/collection-groups';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { RarityBadge } from './rarity-badge';
import { useToast } from './toast-provider';

interface Pickable {
  userCardId: string;
  displayTitle: string;
  /** `#n` tag when the same card appears more than once in its list. */
  copyTag: string | null;
  rarity: RarityTier;
  rarityLabel: string;
  atk: number;
  def: number;
  power: number;
}

function toPickable(card: CollectionCard | PublicInventoryCard, copyTag: string | null): Pickable {
  // Collection rows carry the card face flat; inventory rows nest it under
  // `.card`. Both expose the owned-copy id for pinning the proposal.
  const face = 'card' in card ? card.card : card;
  return {
    userCardId: card.userCardId,
    displayTitle: face.displayTitle,
    copyTag,
    rarity: face.rarity as RarityTier,
    rarityLabel: face.rarityLabel,
    atk: face.atk,
    def: face.def,
    power: face.power,
  };
}

export function TradeProposalModal({
  receiverId,
  receiverUsername,
  onClose,
  onCreated,
}: {
  receiverId: string;
  receiverUsername: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [mine, setMine] = useState<Pickable[] | null>(null);
  const [theirs, setTheirs] = useState<Pickable[] | null>(null);
  const [selectedMine, setSelectedMine] = useState<Set<string>>(new Set());
  const [selectedTheirs, setSelectedTheirs] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { notify } = useToast();

  useEffect(() => {
    let cancelled = false;
    void Promise.all([getCollection({ limit: 200 }), getPublicInventory(receiverId)])
      .then(([collection, inventory]) => {
        if (cancelled) return;
        const mineTags = copyTags(
          collection.cards.map((card) => ({ userCardId: card.userCardId, cardId: card.id })),
        );
        const theirsTags = copyTags(
          inventory.cards.map((card) => ({ userCardId: card.userCardId, cardId: card.card.id })),
        );
        setMine(
          collection.cards.map((card) => toPickable(card, mineTags.get(card.userCardId) ?? null)),
        );
        setTheirs(
          inventory.cards.map((card) => toPickable(card, theirsTags.get(card.userCardId) ?? null)),
        );
      })
      .catch(() => {
        if (!cancelled) {
          setMine([]);
          setTheirs([]);
          setFeedback('Could not load inventories. Close and try again.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [receiverId]);

  function toggle(set: Set<string>, id: string, apply: (next: Set<string>) => void) {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else if (next.size < 6) next.add(id);
    apply(next);
  }

  const givePower = (mine ?? [])
    .filter((c) => selectedMine.has(c.userCardId))
    .reduce((s, c) => s + c.power, 0);
  const getPower = (theirs ?? [])
    .filter((c) => selectedTheirs.has(c.userCardId))
    .reduce((s, c) => s + c.power, 0);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (selectedMine.size === 0 || selectedTheirs.size === 0) {
      setFeedback('Pick at least one card on each side.');
      return;
    }
    setIsSubmitting(true);
    setFeedback(null);
    try {
      await createTrade({
        receiverId,
        senderCardIds: [...selectedMine],
        receiverCardIds: [...selectedTheirs],
        ...(note.trim() ? { senderNote: note.trim() } : {}),
      });
      onCreated();
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.status === 409
          ? `${cause.message} Their inventory may have changed - re-pick and retry.`
          : errorMessage(cause, 'Could not propose the trade.');
      setFeedback(message);
      notify(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  const loading = mine === null || theirs === null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Propose a trade to ${receiverUsername}`}
        className="panel max-h-[90vh] w-full max-w-3xl space-y-4 overflow-y-auto p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="truncate text-base font-semibold text-white">
            Trade with <span className="text-blue-300">{receiverUsername}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-surface-raised hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        {loading ? (
          <p className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading inventories…
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <PickerColumn
                title="You give"
                power={givePower}
                cards={mine ?? []}
                selected={selectedMine}
                onToggle={(id) => toggle(selectedMine, id, setSelectedMine)}
                emptyHint="Your collection is empty - open a pack first."
              />
              <PickerColumn
                title={`${receiverUsername} gives`}
                power={getPower}
                cards={theirs ?? []}
                selected={selectedTheirs}
                onToggle={(id) => toggle(selectedTheirs, id, setSelectedTheirs)}
                emptyHint="They own no cards yet."
              />
            </div>

            <div>
              <label
                htmlFor="trade-note"
                className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
              >
                Note (optional)
              </label>
              <input
                id="trade-note"
                type="text"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={280}
                placeholder="Why is this a fair swap?"
                className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            {feedback ? (
              <p
                role="alert"
                className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
              >
                {feedback}
              </p>
            ) : null}

            <button type="submit" disabled={isSubmitting} className="btn-primary w-full">
              {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              {isSubmitting
                ? 'Proposing…'
                : `Propose ${selectedMine.size} for ${selectedTheirs.size}`}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

function PickerColumn({
  title,
  power,
  cards,
  selected,
  onToggle,
  emptyHint,
}: {
  title: string;
  power: number;
  cards: Pickable[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  emptyHint: string;
}) {
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h3 className="text-xs font-medium uppercase tracking-wider text-slate-400">{title}</h3>
        <span className="font-mono text-xs tabular-nums text-amber-300">
          {formatNumber(power)} PWR
        </span>
      </div>
      {cards.length > 0 ? (
        <ul className="max-h-64 space-y-1.5 overflow-y-auto rounded-lg bg-surface-sunken p-2 ring-1 ring-surface-border">
          {cards.map((card) => {
            const active = selected.has(card.userCardId);
            return (
              <li key={card.userCardId}>
                <button
                  type="button"
                  onClick={() => onToggle(card.userCardId)}
                  aria-pressed={active}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ring-1 ring-inset transition-colors',
                    active
                      ? 'bg-blue-500/15 text-white ring-blue-500/60'
                      : 'bg-surface-raised/40 text-slate-300 ring-transparent hover:bg-surface-raised/70',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px]',
                      active
                        ? 'border-blue-400 bg-blue-500 text-white'
                        : 'border-slate-600 text-transparent',
                    )}
                  >
                    ✓
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {card.displayTitle}
                    {card.copyTag ? (
                      <span className="ml-1 font-mono text-[11px] text-slate-500">
                        {card.copyTag}
                      </span>
                    ) : null}
                  </span>
                  <RarityBadge rarity={card.rarity} />
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
                    {card.atk}/{card.def}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="rounded-lg bg-surface-sunken px-3 py-6 text-center text-xs text-slate-500 ring-1 ring-surface-border">
          {emptyHint}
        </p>
      )}
    </div>
  );
}
