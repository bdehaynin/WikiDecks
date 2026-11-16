import { describe, expect, it, vi } from 'vitest';

import type { DisplayCard } from './card-types';
import { createPackCardFeed, placeholderPackCards } from './pack-card-feed';
import { completedOpening, startProgressiveOpening } from './progressive-pack-opening';

const NO_VARIANT = { isFullArt: false, isShiny: false };
function card(title: string, rarity: DisplayCard['rarity'] = 'COMMON'): DisplayCard {
  return {
    ...placeholderPackCards(1, 'x')[0]!,
    id: title,
    wikiTitle: title,
    displayTitle: title,
    rarity,
  };
}

describe('createPackCardFeed', () => {
  it('starts empty and announces the reveal order once', async () => {
    const { feed, setLineup } = createPackCardFeed(2);
    const listener = vi.fn();
    feed.subscribe(listener);
    expect(feed.total).toBe(2);
    expect(feed.lineup()).toBeNull();
    expect(feed.card(0)).toBeUndefined();
    const before = feed.version();

    setLineup({ rarities: ['COMMON', 'RARE'], variants: [NO_VARIANT, NO_VARIANT] });
    await feed.lineupReady;
    expect(feed.lineup()?.rarities).toEqual(['COMMON', 'RARE']);
    expect(feed.version()).toBeGreaterThan(before);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('resolves each slot when its card arrives and keeps the others pending', async () => {
    const { feed, setCard } = createPackCardFeed(2);
    let secondArrived = false;
    void feed.arrived[1]!.then(() => (secondArrived = true));
    setCard(0, card('First'));
    await feed.arrived[0];
    expect(feed.card(0)?.displayTitle).toBe('First');
    await Promise.resolve();
    expect(secondArrived).toBe(false);
    setCard(1, card('Second'));
    await feed.arrived[1];
    expect(secondArrived).toBe(true);
  });

  it('lets a delivered card correct the announced rarity and variant of its slot', () => {
    const { feed, setLineup, setCard } = createPackCardFeed(2);
    setLineup({ rarities: ['COMMON', 'RARE'], variants: [NO_VARIANT, NO_VARIANT] });
    setCard(1, card('Replacement', 'LEGENDARY'), 'LEGENDARY', { isFullArt: false, isShiny: true });
    expect(feed.lineup()?.rarities).toEqual(['COMMON', 'LEGENDARY']);
    expect(feed.lineup()?.variants[1]).toEqual({ isFullArt: false, isShiny: true });
  });

  it('attaches owned-copy ids only when the purchase is committed', () => {
    const { feed, setCard, commit } = createPackCardFeed(2);
    setCard(0, card('First'));
    setCard(1, card('Second'));
    expect(feed.card(0)?.userCardId).toBeUndefined();
    const before = feed.version();
    commit(['copy-1', 'copy-2']);
    expect(feed.card(0)?.userCardId).toBe('copy-1');
    expect(feed.card(1)?.userCardId).toBe('copy-2');
    expect(feed.version()).toBeGreaterThan(before);
  });

  it('replays artwork hints to late listeners and ignores hints for delivered cards', () => {
    const { feed, hintArtwork, setCard } = createPackCardFeed(3);
    hintArtwork(0, 'https://example.test/a.jpg');
    setCard(1, card('Second'));
    hintArtwork(1, 'https://example.test/late.jpg');
    hintArtwork(9, 'https://example.test/out-of-range.jpg');
    const seen: Array<[number, string]> = [];
    const stop = feed.onArtworkHint((index, url) => seen.push([index, url]));
    hintArtwork(2, 'https://example.test/c.jpg');
    stop();
    hintArtwork(2, 'https://example.test/ignored.jpg');
    expect(seen).toEqual([
      [0, 'https://example.test/a.jpg'],
      [2, 'https://example.test/c.jpg'],
    ]);
  });

  it('stops notifying after unsubscribe', () => {
    const { feed, setCard } = createPackCardFeed(1);
    const listener = vi.fn();
    const stop = feed.subscribe(listener);
    stop();
    setCard(0, card('Only'));
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('progressive opening helpers', () => {
  const pack = {
    id: 'themed:test',
    name: 'Test',
    description: '',
    cardCount: 3,
    cost: 10,
    weights: { COMMON: 1, PC: 0, RARE: 0, SUPER_RARE: 0, ULTRA_RARE: 0, LEGENDARY: 0 },
    accent: '',
  };

  it('starts with one placeholder per card and a unique key per opening', () => {
    const first = startProgressiveOpening(pack);
    const second = startProgressiveOpening(pack);
    expect(first.opening.cards).toHaveLength(3);
    expect(new Set(first.opening.cards.map((entry) => entry.id)).size).toBe(3);
    expect(first.opening.seed).not.toBe(second.opening.seed);
    expect(first.controller.feed.total).toBe(3);
    expect(first.opening.deliveredRarities).toEqual([]);
  });

  it('builds the finished opening for resume under the same key', () => {
    const { opening } = startProgressiveOpening(pack);
    const finished = completedOpening(opening, [
      { rarity: 'COMMON', variant: NO_VARIANT, card: card('A') },
      { rarity: 'RARE', variant: NO_VARIANT, card: card('B', 'RARE') },
      { rarity: 'LEGENDARY', variant: NO_VARIANT, card: card('C', 'LEGENDARY') },
    ]);
    expect(finished.seed).toBe(opening.seed);
    expect(finished.cards.map((entry) => entry.displayTitle)).toEqual(['A', 'B', 'C']);
    expect(finished.deliveredRarities).toEqual(['COMMON', 'RARE', 'LEGENDARY']);
    expect(finished.variants).toHaveLength(3);
  });
});
