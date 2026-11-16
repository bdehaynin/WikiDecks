/**
 * lib/pack-card-feed.ts
 * ---------------------------------------------------------------------------
 * A pack whose cards arrive one by one.
 *
 * The opening screen normally receives a finished `PackOpening`. For a pack
 * that is still being built on the server, the panel instead mounts the screen
 * at the click with placeholder cards and a feed: the reveal order, each
 * card's artwork and then the card itself are pushed in as the server reports
 * them, and the screen shows a card once it has arrived. The feed is a plain
 * external store (subscribe + version) so React re-renders on every change
 * without the `PackOpening` object changing identity mid-reveal.
 */

import type { DisplayCard } from './card-types';
import type { CardVariant } from './cards/variants';
import type { RarityTier } from './scoring';

export interface PackLineup {
  /** Rarity per slot, in reveal order. */
  rarities: RarityTier[];
  /** Variant treatment per slot, index-aligned with `rarities`. */
  variants: CardVariant[];
}

export interface PackCardFeed {
  /** Number of cards in the pack; fixed from the start. */
  readonly total: number;
  /** The reveal order, or `null` until the server has announced it. */
  lineup(): PackLineup | null;
  /** Resolves once the reveal order is known. */
  readonly lineupReady: Promise<void>;
  /** A slot's card once it has fully arrived. */
  card(index: number): DisplayCard | undefined;
  /** Per slot: resolves when that card has arrived. Never rejects. */
  readonly arrived: readonly Promise<void>[];
  /** Changes on every update; the snapshot for `useSyncExternalStore`. */
  version(): number;
  /** Notifies on every update. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Notifies when a slot's artwork is known ahead of its card. Replays earlier hints. */
  onArtworkHint(listener: (index: number, imageUrl: string) => void): () => void;
}

export interface PackCardFeedController {
  readonly feed: PackCardFeed;
  setLineup(lineup: PackLineup): void;
  hintArtwork(index: number, imageUrl: string): void;
  /** Deliver a slot's final card, with its actual rarity and variant. */
  setCard(index: number, card: DisplayCard, rarity?: RarityTier, variant?: CardVariant): void;
  /** The purchase is committed: attach the owned-copy id to each delivered card. */
  commit(userCardIds: readonly (string | undefined)[]): void;
}

const NO_VARIANT: CardVariant = { isFullArt: false, isShiny: false };

export function createPackCardFeed(total: number): PackCardFeedController {
  const cards: Array<DisplayCard | undefined> = Array.from({ length: total }, () => undefined);
  const hints = new Map<number, string>();
  const listeners = new Set<() => void>();
  const hintListeners = new Set<(index: number, imageUrl: string) => void>();
  let lineup: PackLineup | null = null;
  let version = 0;

  let resolveLineup!: () => void;
  const lineupReady = new Promise<void>((resolve) => (resolveLineup = resolve));
  const resolvers: Array<() => void> = [];
  const arrived = cards.map(
    (_, index) => new Promise<void>((resolve) => (resolvers[index] = resolve)),
  );

  const changed = () => {
    version += 1;
    for (const listener of [...listeners]) listener();
  };

  const feed: PackCardFeed = {
    total,
    lineup: () => lineup,
    lineupReady,
    card: (index) => cards[index],
    arrived,
    version: () => version,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onArtworkHint(listener) {
      hintListeners.add(listener);
      for (const [index, imageUrl] of hints) listener(index, imageUrl);
      return () => hintListeners.delete(listener);
    },
  };

  return {
    feed,
    setLineup(next) {
      lineup = { rarities: [...next.rarities], variants: [...next.variants] };
      resolveLineup();
      changed();
    },
    hintArtwork(index, imageUrl) {
      if (index < 0 || index >= total || cards[index] || hints.has(index)) return;
      hints.set(index, imageUrl);
      for (const listener of [...hintListeners]) listener(index, imageUrl);
    },
    setCard(index, card, rarity, variant) {
      if (index < 0 || index >= total) return;
      cards[index] = card;
      // A replacement card can differ from what the reveal order announced.
      if (lineup) {
        lineup.rarities[index] = rarity ?? card.rarity;
        lineup.variants[index] = variant ?? lineup.variants[index] ?? NO_VARIANT;
      }
      resolvers[index]?.();
      changed();
    },
    commit(userCardIds) {
      cards.forEach((card, index) => {
        const userCardId = userCardIds[index];
        if (card && userCardId) cards[index] = { ...card, userCardId };
      });
      changed();
    },
  };
}

/** Stand-in cards for slots that have not arrived; never shown, only counted. */
export function placeholderPackCards(total: number, seed: string): DisplayCard[] {
  return Array.from({ length: total }, (_, index) => ({
    id: `${seed}-pending-${index}`,
    wikiTitle: '',
    displayTitle: '',
    snippet: '',
    imageUrl: null,
    rarity: 'COMMON' as RarityTier,
    rarityLabel: '',
    raritySlug: 'common',
    atk: 0,
    def: 0,
    power: 0,
    pageviews: 0,
    categories: [],
    pageUrl: '',
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  }));
}
