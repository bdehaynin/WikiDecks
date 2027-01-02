// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CollectionCard, ShowcaseCardView } from '@/lib/api-client';
import { ShowcaseGallery, rarestToAdd, type GalleryDraft } from './showcase-gallery';

const picker = vi.hoisted(() => ({
  choose: null as null | ((card: CollectionCard) => void),
}));
vi.mock('./owned-card-picker', () => ({
  OwnedCardPicker: ({ onSelect }: { onSelect: (card: CollectionCard) => void }) => {
    picker.choose = onSelect;
    return <p>Picker</p>;
  },
}));
const collection = vi.hoisted(() => ({ cards: [] as unknown[] }));
vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<object>()),
  getCollection: async () => ({ cards: collection.cards }),
}));
vi.mock('./wiki-card', () => ({
  WikiCard: ({ onSelect, selectLabel }: { onSelect?: () => void; selectLabel: string }) => (
    <button type="button" onClick={onSelect}>
      {selectLabel}
    </button>
  ),
}));

function card(n: number): ShowcaseCardView {
  return {
    id: `card-${n}`,
    userCardId: `copy-${n}`,
    wikiTitle: `Article ${n}`,
    displayTitle: `Article ${n}`,
    snippet: '',
    pageviews: 1,
    pageUrl: '',
    imageUrl: null,
    rarity: 'COMMON',
    rarityLabel: 'Common',
    atk: 1,
    def: 1,
    power: 1,
    isSensitive: false,
    variant: { isFullArt: false, isShiny: false },
  };
}

afterEach(cleanup);

describe('ShowcaseGallery', () => {
  it('shows a card once after it was left out, picked again and given room', async () => {
    const saved: GalleryDraft[] = [];
    render(
      <ShowcaseGallery
        gallery={{ index: 0, name: 'Best', layout: 'classic' }}
        cards={[card(1), card(2), card(3), card(4)]}
        isSelf
        onSave={async (draft) => {
          saved.push(draft);
          return true;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit Best' }));
    // Three places: the fourth card is left out.
    fireEvent.click(screen.getByRole('button', { name: /podium/i }));
    fireEvent.click(screen.getByRole('button', { name: /Article 1, place 1/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    act(() => picker.choose!(card(4) as unknown as CollectionCard));
    fireEvent.click(screen.getByRole('button', { name: /classic/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await act(async () => {});
    expect(saved[0]!.cardIds.filter(Boolean).sort()).toEqual(['copy-2', 'copy-3', 'copy-4']);
  });

  it('fills an empty gallery with the rarest cards, one of each, for the player to confirm', async () => {
    collection.cards = [
      card(1),
      { ...card(1), userCardId: 'copy-1b' },
      { ...card(2), isSensitive: true },
      card(3),
    ];
    const saved: GalleryDraft[] = [];
    render(
      <ShowcaseGallery
        gallery={{ index: 0, name: 'Best', layout: 'classic' }}
        cards={[]}
        isSelf
        onSave={async (draft) => {
          saved.push(draft);
          return true;
        }}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add my rarest' }));
    });
    expect(saved).toEqual([]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    });
    expect(saved[0]!.cardIds).toEqual(['copy-1', 'copy-3', '', '']);
  });

  it('adds only as many cards as there is room, and none already shown', () => {
    const owned = [1, 2, 3, 4].map((n) => card(n) as unknown as CollectionCard);
    expect(rarestToAdd(owned, [card(2), null, null], 2).map((c) => c.id)).toEqual([
      'card-1',
      'card-3',
    ]);
  });
});
